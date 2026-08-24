import { newId } from "./store";
import type {
  ManuscriptChapter,
  ManuscriptRevision,
  ManuscriptRevisionReason,
  ManuscriptRichContent,
  Project,
} from "./types";

const MAX_REVISIONS_PER_CHAPTER = 20;

export function appendManuscriptRevision(
  project: Project,
  chapter: ManuscriptChapter,
  reason: ManuscriptRevisionReason
): ManuscriptRevision {
  const revision: ManuscriptRevision = {
    id: newId("rev"),
    chapterId: chapter.id,
    content: chapter.content,
    version: chapter.version,
    createdAt: Date.now(),
    reason,
  };
  const other = project.manuscriptRevisions.filter((item) => item.chapterId !== chapter.id);
  const chapterRevisions = project.manuscriptRevisions
    .filter((item) => item.chapterId === chapter.id)
    .concat(revision)
    .slice(-MAX_REVISIONS_PER_CHAPTER);
  project.manuscriptRevisions = other.concat(chapterRevisions);
  return revision;
}

export function findChapter(project: Project, chapterId: string): ManuscriptChapter | null {
  return project.manuscripts.find((chapter) => chapter.id === chapterId) || null;
}

export function updateChapter(input: {
  project: Project;
  chapterId: string;
  baseVersion: number;
  title?: string;
  content?: string;
  contentRich?: ManuscriptRichContent | null;
  order?: number;
  checkpoint?: "ai-apply" | "manual";
}): { ok: true; chapter: ManuscriptChapter } | { ok: false; reason: "not-found" | "version-conflict" } {
  const chapter = findChapter(input.project, input.chapterId);
  if (!chapter) return { ok: false, reason: "not-found" };
  if (chapter.version !== input.baseVersion) return { ok: false, reason: "version-conflict" };

  if (input.checkpoint === "ai-apply") appendManuscriptRevision(input.project, chapter, "before-ai-apply");
  if (input.checkpoint === "manual") appendManuscriptRevision(input.project, chapter, "manual");

  if (typeof input.title === "string" && input.title.trim()) chapter.title = input.title.trim().slice(0, 120);
  if (typeof input.content === "string") chapter.content = input.content;
  if (input.contentRich !== undefined) chapter.contentRich = input.contentRich;
  chapter.version += 1;
  chapter.updatedAt = Date.now();

  if (typeof input.order === "number" && Number.isFinite(input.order)) {
    const others = input.project.manuscripts.filter((item) => item.id !== chapter.id).sort((a, b) => a.order - b.order);
    const target = Math.max(0, Math.min(others.length, Math.trunc(input.order)));
    others.splice(target, 0, chapter);
    input.project.manuscripts = others.map((item, index) => ({ ...item, order: index }));
  }

  if (input.checkpoint === "ai-apply") appendManuscriptRevision(input.project, chapter, "after-ai-apply");
  return { ok: true, chapter };
}
