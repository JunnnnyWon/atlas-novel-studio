import { visibleChapters } from "./source-lifecycle";
import type { ArcSummary, ManuscriptChapter, Project, VersionedSummary } from "./types";

export const ARC_SIZE = 15;
const CHAPTER_SUMMARY_CHARS = 420;

function firstSentences(text: string, maxChars: number): string {
  const trimmed = text.replace(/\s+/g, " ").trim();
  if (trimmed.length <= maxChars) return trimmed;
  const cut = trimmed.slice(0, maxChars);
  const lastStop = Math.max(cut.lastIndexOf("."), cut.lastIndexOf("다."), cut.lastIndexOf("요."));
  return (lastStop > 80 ? cut.slice(0, lastStop + 1) : cut).trim();
}

export function snapshotChapterSummary(chapter: ManuscriptChapter, now = Date.now()): VersionedSummary | undefined {
  const content = chapter.content;
  if (typeof content !== "string" || content.trim().length < 8) return chapter.summary;
  return {
    text: firstSentences(content, CHAPTER_SUMMARY_CHARS),
    sourceVersions: [{ chapterId: chapter.id, version: chapter.version }],
    updatedAt: now,
  };
}

export function refreshSerialSummaries(project: Project, now = Date.now()): Project {
  const live = visibleChapters(project);
  for (const chapter of live) {
    if (typeof chapter.content === "string" && chapter.content.trim().length >= 8) {
      const currentVersion = chapter.summary?.sourceVersions[0]?.version;
      if (currentVersion !== chapter.version) chapter.summary = snapshotChapterSummary(chapter, now);
    }
  }
  const arcs: ArcSummary[] = [];
  for (let start = 0; start < live.length; start += ARC_SIZE) {
    const bundle = live.slice(start, start + ARC_SIZE);
    const fromOrder = bundle[0]?.order ?? start;
    const toOrder = bundle[bundle.length - 1]?.order ?? fromOrder;
    arcs.push({
      id: `arc-${fromOrder}-${toOrder}`,
      fromOrder,
      toOrder,
      text: bundle.map((chapter) => `${chapter.title}: ${firstSentences(chapter.summary?.text || "", 80)}`.trim()).join(" · "),
      sourceVersions: bundle.map((chapter) => ({ chapterId: chapter.id, version: chapter.version })),
      updatedAt: now,
    });
  }
  project.arcSummaries = arcs;
  project.projectSummary = {
    text: [
      project.logline,
      project.premise,
      ...arcs.map((arc) => `${arc.fromOrder + 1}–${arc.toOrder + 1}화: ${firstSentences(arc.text, 220)}`),
    ].filter(Boolean).join("\n"),
    sourceVersions: live.map((chapter) => ({ chapterId: chapter.id, version: chapter.version })),
    updatedAt: now,
  };
  return project;
}

export function nearbyChapterIds(project: Project, throughChapterOrder?: number, radius = 1): Set<string> {
  const live = visibleChapters(project);
  const current = typeof throughChapterOrder === "number"
    ? live.filter((chapter) => chapter.order <= throughChapterOrder).at(-1)
    : live.at(-1);
  if (!current) return new Set();
  const ids = new Set<string>();
  for (const chapter of live) {
    if (Math.abs(chapter.order - current.order) <= radius && chapter.order <= current.order) ids.add(chapter.id);
  }
  return ids;
}

export function serialAskContextBlock(project: Project, throughChapterOrder?: number): string {
  const live = visibleChapters(project);
  const through = typeof throughChapterOrder === "number" ? throughChapterOrder : live.at(-1)?.order;
  const arc = (project.arcSummaries || []).find((item) =>
    typeof through === "number" && item.fromOrder <= through && through <= item.toOrder
  );
  return [
    project.projectSummary?.text ? `[작품 요약]\n${project.projectSummary.text}` : "",
    arc ? `[아크 요약 ${arc.fromOrder + 1}–${arc.toOrder + 1}화]\n${arc.text}` : "",
  ].filter(Boolean).join("\n\n");
}

export function serialContextUsesFullBodies(text: string, project: Project): boolean {
  return visibleChapters(project).filter((chapter) => typeof chapter.content === "string" && chapter.content.length > 80)
    .filter((chapter) => text.includes(chapter.content!)).length > 4;
}
