import { isOverviewWritten } from "./overview-status";
import { nearbyChapterIds, serialAskContextBlock } from "./serial-summaries";
import { visibleChapters } from "./source-lifecycle";
import type { SpanHit } from "./retrieval";
import { buildSource, sourceOrdinalFromId } from "./spans";
import type { Project, Source } from "./types";

export const OVERVIEW_SOURCE_ID = "src_overview";

export function liveManuscriptSourceId(chapterId: string): string {
  return `msrc_${chapterId}`;
}

export function isWholeWorkQuestion(question: string): boolean {
  return /(?:무슨\s*)?(?:내용|줄거리|이야기)|개요|주인공|심리|내면|설명해|요약|어떤\s*(?:소설|작품)|뭐에\s*관한|누구/.test(
    question
  );
}

export function overviewContextBlock(project: Project): string {
  if (!isOverviewWritten(project)) return "";
  const characters = project.characters
    .map((character) => {
      const role = character.role ? ` (${character.role})` : "";
      const note = character.note ? `: ${character.note}` : "";
      return `- ${character.name}${role}${note}`;
    })
    .join("\n");
  const episodes = project.episodeSeeds
    .map((episode) => `- ${episode.no}화 ${episode.title}${episode.beat ? `: ${episode.beat}` : ""}`.trim())
    .join("\n");
  return [
    project.title.trim() ? `제목: ${project.title.trim()}` : "",
    project.genre.trim() ? `장르: ${project.genre.trim()}` : "",
    project.logline.trim() ? `한 줄: ${project.logline.trim()}` : "",
    project.premise.trim() ? `전제: ${project.premise.trim()}` : "",
    characters ? `인물:\n${characters}` : "",
    episodes ? `회차:\n${episodes}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

function overviewSource(project: Project): Source | null {
  const text = overviewContextBlock(project);
  if (!text) return null;
  return buildSource({
    id: OVERVIEW_SOURCE_ID,
    ordinal: sourceOrdinalFromId(OVERVIEW_SOURCE_ID),
    label: "작품 개요",
    kind: "note",
    text,
    createdAt: project.updatedAt,
  });
}

function liveManuscriptSources(project: Project): Source[] {
  const through = visibleChapters(project).at(-1)?.order;
  const rawIds = nearbyChapterIds(project, through);
  const raw = visibleChapters(project).flatMap((chapter) => {
    if (!rawIds.has(chapter.id) || typeof chapter.content !== "string" || chapter.content.trim().length < 10) return [];
    const id = liveManuscriptSourceId(chapter.id);
    const source = buildSource({
      id,
      ordinal: sourceOrdinalFromId(id),
      label: chapter.title.trim() || "회차",
      kind: "manuscript",
      text: chapter.content,
      createdAt: chapter.updatedAt || project.updatedAt,
    });
    source.manuscriptChapterId = chapter.id;
    source.lineageKey = `chapter:${chapter.id}`;
    source.state = "active";
    source.manuscriptVersion = chapter.version;
    return [source];
  });
  const summaryText = serialAskContextBlock(project, through);
  if (!summaryText.trim()) return raw;
  const summary = buildSource({
    id: "src_serial_summary",
    ordinal: sourceOrdinalFromId("src_serial_summary"),
    label: "장편 요약",
    kind: "note",
    text: summaryText,
    createdAt: project.updatedAt,
  });
  return [summary, ...raw];
}

/** Live overview + current manuscripts, so 물어보기 does not depend on extract/approve. */
export function withAskRetrievalSources(project: Project): Project {
  const extras = [...liveManuscriptSources(project)];
  const overview = overviewSource(project);
  if (overview) extras.unshift(overview);
  const liveChapterIds = new Set(extras.map((source) => source.manuscriptChapterId).filter(Boolean));
  const kept = project.sources.filter(
    (source) =>
      source.id !== OVERVIEW_SOURCE_ID &&
      !source.id.startsWith("msrc_") &&
      !(source.manuscriptChapterId && liveChapterIds.has(source.manuscriptChapterId))
  );
  return { ...project, sources: extras.concat(kept) };
}

function seedable(source: Source): boolean {
  return source.id === OVERVIEW_SOURCE_ID || source.kind === "manuscript";
}

/** When the question is about the whole work, or retrieval missed, seed overview/chapter openings. */
export function seedAskSpans(project: Project, existing: SpanHit[], question: string, k = 8): SpanHit[] {
  if (existing.length >= 3 && !isWholeWorkQuestion(question)) return existing;
  const seen = new Set(existing.map((hit) => hit.span.id));
  const seeded: SpanHit[] = [];
  for (const source of project.sources) {
    if (!seedable(source)) continue;
    const take = source.id === OVERVIEW_SOURCE_ID ? source.spans.length : 3;
    for (const span of source.spans.slice(0, take)) {
      if (seen.has(span.id)) continue;
      seen.add(span.id);
      seeded.push({ span, score: 0.05, sourceLabel: source.label });
    }
  }
  return seeded.concat(existing).slice(0, Math.max(k, existing.length));
}
