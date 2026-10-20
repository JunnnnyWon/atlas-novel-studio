import { plainTextFromTipTapJson, plainTextToTipTapDoc } from "./manuscript-plain";
import { manuscriptChecksum } from "./checksum";
import { newId } from "./store";
import { softDeleteChapter } from "./source-lifecycle";
import type {
  ChapterWorkflowStatus,
  ManuscriptChapter,
  ManuscriptRevision,
  ManuscriptRevisionReason,
  ManuscriptRichContent,
  Project,
} from "./types";
import { isChapterWorkflowStatus, normalizeChapterWorkflow } from "./chapter-workflow";
import { parseEpisodeHeading } from "./episode-headings";

const MAX_REVISIONS_PER_CHAPTER = 20;

export function appendManuscriptRevision(
  project: Project,
  chapter: ManuscriptChapter,
  reason: ManuscriptRevisionReason
): ManuscriptRevision {
  const revision: ManuscriptRevision = {
    id: newId("rev"),
    chapterId: chapter.id,
    title: chapter.title,
    content: chapter.content || "",
    contentRich: chapter.contentRich ?? null,
    version: chapter.version,
    checksum: manuscriptChecksum(chapter.content || "", chapter.contentRich),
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

export function findChapter(project: Project, chapterId: string, options?: { includeDeleted?: boolean }): ManuscriptChapter | null {
  const chapter = project.manuscripts.find((item) => item.id === chapterId) || null;
  if (!chapter) return null;
  if (chapter.deletedAt && !options?.includeDeleted) return null;
  return chapter;
}

export function updateChapter(input: {
  project: Project;
  chapterId: string;
  baseVersion: number;
  title?: string;
  content?: string;
  contentRich?: ManuscriptRichContent | null;
  order?: number;
  checkpoint?: "ai-apply" | "manual" | "autosave-checkpoint" | "conflict-recovery";
  workflowStatus?: ChapterWorkflowStatus;
  targetCharacters?: number | null;
  deadlineAt?: number | null;
  publishedAt?: number | null;
  povCharacter?: string | null;
  chapterGoal?: string | null;
  authorNote?: string | null;
  hookNote?: string | null;
}): { ok: true; chapter: ManuscriptChapter } | { ok: false; reason: "not-found" | "version-conflict" } {
  const chapter = findChapter(input.project, input.chapterId);
  if (!chapter) return { ok: false, reason: "not-found" };
  if (chapter.version !== input.baseVersion) return { ok: false, reason: "version-conflict" };

  const contentTouched = input.title !== undefined || input.content !== undefined
    || input.contentRich !== undefined || input.order !== undefined;
  const workflowTouched = input.workflowStatus !== undefined || input.targetCharacters !== undefined
    || input.deadlineAt !== undefined || input.publishedAt !== undefined
    || input.povCharacter !== undefined || input.chapterGoal !== undefined
    || input.authorNote !== undefined || input.hookNote !== undefined;

  if (contentTouched) {
    if (input.checkpoint === "ai-apply") appendManuscriptRevision(input.project, chapter, "before-ai-apply");
    if (input.checkpoint === "manual") appendManuscriptRevision(input.project, chapter, "manual");
    if (input.checkpoint === "autosave-checkpoint") appendManuscriptRevision(input.project, chapter, "autosave-checkpoint");
    if (input.checkpoint === "conflict-recovery") appendManuscriptRevision(input.project, chapter, "conflict-recovery");

    if (typeof input.title === "string" && input.title.trim()) chapter.title = input.title.trim().slice(0, 120);
    if (input.contentRich !== undefined) {
      chapter.contentRich = input.contentRich;
      const derived = input.contentRich ? plainTextFromTipTapJson(input.contentRich) : "";
      chapter.content = derived || (typeof input.content === "string" ? input.content : chapter.content);
    } else if (typeof input.content === "string") {
      chapter.content = input.content;
    }
    chapter.version += 1;
  }

  if (workflowTouched) {
    Object.assign(chapter, normalizeChapterWorkflow({
      ...chapter,
      workflowStatus: input.workflowStatus === undefined || !isChapterWorkflowStatus(input.workflowStatus)
        ? chapter.workflowStatus
        : input.workflowStatus,
      targetCharacters: input.targetCharacters === undefined ? chapter.targetCharacters : (input.targetCharacters ?? undefined),
      deadlineAt: input.deadlineAt === undefined ? chapter.deadlineAt : (input.deadlineAt ?? undefined),
      publishedAt: input.publishedAt === undefined ? chapter.publishedAt : (input.publishedAt ?? undefined),
      povCharacter: input.povCharacter === undefined ? chapter.povCharacter : (input.povCharacter ?? undefined),
      chapterGoal: input.chapterGoal === undefined ? chapter.chapterGoal : (input.chapterGoal ?? undefined),
      authorNote: input.authorNote === undefined ? chapter.authorNote : (input.authorNote ?? undefined),
      hookNote: input.hookNote === undefined ? chapter.hookNote : (input.hookNote ?? undefined),
    }));
  }

  chapter.updatedAt = Date.now();

  if (typeof input.order === "number" && Number.isFinite(input.order)) {
    const others = input.project.manuscripts.filter((item) => item.id !== chapter.id).sort((a, b) => a.order - b.order);
    const target = Math.max(0, Math.min(others.length, Math.trunc(input.order)));
    others.splice(target, 0, chapter);
    input.project.manuscripts = others.map((item, index) => ({ ...item, order: index }));
  }

  if (contentTouched && input.checkpoint === "ai-apply") appendManuscriptRevision(input.project, chapter, "after-ai-apply");
  // Reordering replaces every chapter object; return the one that is now in the project.
  const current = input.project.manuscripts.find((item) => item.id === chapter.id) || chapter;
  return { ok: true, chapter: current };
}

/** Merge two adjacent live chapters into the earlier one, then soft-delete the later. */
export function mergeAdjacentChapters(project: Project, keepId: string, dropId: string): {
  ok: true;
  chapter: ManuscriptChapter;
} | { ok: false; reason: "not-found" | "not-adjacent" } {
  const keep = findChapter(project, keepId);
  const drop = findChapter(project, dropId);
  if (!keep || !drop) return { ok: false, reason: "not-found" };
  if (Math.abs(keep.order - drop.order) !== 1) return { ok: false, reason: "not-adjacent" };
  const first = keep.order <= drop.order ? keep : drop;
  const second = keep.order <= drop.order ? drop : keep;
  appendManuscriptRevision(project, first, "manual");
  const firstDoc = first.contentRich && first.contentRich.type === "doc"
    ? first.contentRich
    : plainTextToTipTapDoc(first.content || "");
  const secondDoc = second.contentRich && second.contentRich.type === "doc"
    ? second.contentRich
    : plainTextToTipTapDoc(second.content || "");
  const firstBlocks = Array.isArray(firstDoc.content) ? firstDoc.content : [];
  const secondBlocks = Array.isArray(secondDoc.content) ? secondDoc.content : [];
  first.contentRich = {
    type: "doc",
    content: [...firstBlocks, ...secondBlocks],
  };
  first.content = plainTextFromTipTapJson(first.contentRich) || `${first.content || ""}${second.content ? `\n\n${second.content}` : ""}`;
  first.version += 1;
  first.updatedAt = Date.now();
  const deleted = softDeleteChapter(project, second.id);
  if (!deleted.ok) return { ok: false, reason: "not-found" };
  return { ok: true, chapter: first };
}

export type SplitChapterFailure = "not-found" | "version-conflict" | "invalid-position" | "empty-part";

function blockText(block: unknown): string {
  return plainTextFromTipTapJson({ type: "doc", content: [block] });
}

/**
 * Split one live chapter into two at a top-level block boundary chosen by the
 * writer. Blocks before `blockIndex` stay in the chapter; the rest become a new
 * chapter right after it. If the first moved block is an episode heading line
 * ("2화", "제2화 만남", "[2화]"), it becomes the new chapter's title and is
 * removed from the body so the title is not duplicated.
 */
export function splitChapterAt(project: Project, input: {
  chapterId: string;
  baseVersion: number;
  blockIndex: number;
  title?: string;
}): { ok: true; chapter: ManuscriptChapter; created: ManuscriptChapter } | { ok: false; reason: SplitChapterFailure } {
  const chapter = findChapter(project, input.chapterId);
  if (!chapter) return { ok: false, reason: "not-found" };
  if (chapter.version !== input.baseVersion) return { ok: false, reason: "version-conflict" };

  const doc = chapter.contentRich && chapter.contentRich.type === "doc"
    ? chapter.contentRich
    : plainTextToTipTapDoc(chapter.content || "");
  const blocks = Array.isArray(doc.content) ? doc.content : [];
  const index = Math.trunc(input.blockIndex);
  if (!Number.isFinite(input.blockIndex) || index < 1 || index >= blocks.length) {
    return { ok: false, reason: "invalid-position" };
  }

  const head = blocks.slice(0, index);
  let tail = blocks.slice(index);
  const headingTitle = parseEpisodeHeading(blockText(tail[0]));
  if (headingTitle) tail = tail.slice(1);

  const headDoc: ManuscriptRichContent = { ...doc, type: "doc", content: head };
  const tailDoc: ManuscriptRichContent = { ...doc, type: "doc", content: tail.length ? tail : [{ type: "paragraph" }] };
  const headText = plainTextFromTipTapJson(headDoc);
  const tailText = plainTextFromTipTapJson(tailDoc);
  if (!headText.trim() || !tailText.trim()) return { ok: false, reason: "empty-part" };

  appendManuscriptRevision(project, chapter, "manual");
  const now = Date.now();
  chapter.contentRich = headDoc;
  chapter.content = headText;
  chapter.version += 1;
  chapter.updatedAt = now;

  const requestedTitle = (input.title || "").trim();
  const created: ManuscriptChapter = {
    id: newId("chapter"),
    title: (requestedTitle || headingTitle || `${visibleNumber(project, chapter) + 1}화`).slice(0, 120),
    order: chapter.order + 1,
    content: tailText,
    contentRich: tailDoc,
    version: 1,
    createdAt: now,
    updatedAt: now,
  };
  for (const item of project.manuscripts) {
    if (item.order > chapter.order) item.order += 1;
  }
  project.manuscripts.push(created);
  project.manuscripts.sort((a, b) => a.order - b.order);
  return { ok: true, chapter, created };
}

/** 1-based position of a chapter among live chapters, used for the default "N화" title. */
function visibleNumber(project: Project, chapter: ManuscriptChapter): number {
  const live = project.manuscripts.filter((item) => !item.deletedAt).sort((a, b) => a.order - b.order);
  return live.findIndex((item) => item.id === chapter.id) + 1;
}
