import type { ChapterWorkflowStatus, ManuscriptChapter } from "./types";

export const CHAPTER_WORKFLOW_STATUSES = ["idea", "draft", "revision", "reviewed", "published"] as const;

export const CHAPTER_WORKFLOW_LABEL: Record<ChapterWorkflowStatus, string> = {
  idea: "아이디어",
  draft: "초고",
  revision: "수정",
  reviewed: "검토됨",
  published: "공개",
};

export const CHAPTER_ROW_HEIGHT_PX = 58;

export function isChapterWorkflowStatus(value: unknown): value is ChapterWorkflowStatus {
  return CHAPTER_WORKFLOW_STATUSES.includes(value as ChapterWorkflowStatus);
}

export function normalizeChapterWorkflow(chapter: Partial<ManuscriptChapter>): Pick<
  ManuscriptChapter,
  "workflowStatus" | "targetCharacters" | "deadlineAt" | "publishedAt" | "povCharacter" | "chapterGoal" | "authorNote" | "hookNote"
> {
  return {
    workflowStatus: isChapterWorkflowStatus(chapter.workflowStatus) ? chapter.workflowStatus : "draft",
    targetCharacters: typeof chapter.targetCharacters === "number" && Number.isFinite(chapter.targetCharacters)
      ? Math.max(0, Math.trunc(chapter.targetCharacters))
      : undefined,
    deadlineAt: typeof chapter.deadlineAt === "number" ? chapter.deadlineAt : undefined,
    publishedAt: typeof chapter.publishedAt === "number" ? chapter.publishedAt : undefined,
    povCharacter: typeof chapter.povCharacter === "string" ? chapter.povCharacter.slice(0, 80) : undefined,
    chapterGoal: typeof chapter.chapterGoal === "string" ? chapter.chapterGoal.slice(0, 400) : undefined,
    authorNote: typeof chapter.authorNote === "string" ? chapter.authorNote.slice(0, 800) : undefined,
    hookNote: typeof chapter.hookNote === "string" ? chapter.hookNote.slice(0, 400) : undefined,
  };
}

export function filterChapters<T extends Pick<ManuscriptChapter, "title" | "workflowStatus" | "order" | "deletedAt">>(
  chapters: T[],
  options: { status?: ChapterWorkflowStatus | "all"; query?: string } = {},
): T[] {
  const status = options.status && options.status !== "all" ? options.status : undefined;
  const query = (options.query || "").trim().toLowerCase();
  return chapters
    .filter((chapter) => !chapter.deletedAt)
    .filter((chapter) => !status || (chapter.workflowStatus || "draft") === status)
    .filter((chapter) => !query || chapter.title.toLowerCase().includes(query))
    .sort((left, right) => left.order - right.order);
}

export function chapterListWindow<T>(chapters: T[], scrollTop: number, viewportHeight: number, rowHeight = CHAPTER_ROW_HEIGHT_PX) {
  const start = Math.max(0, Math.floor(scrollTop / rowHeight) - 4);
  const visible = Math.ceil(viewportHeight / rowHeight) + 8;
  const end = Math.min(chapters.length, start + visible);
  return { start, end, offsetY: start * rowHeight, height: chapters.length * rowHeight };
}

/** Map a pointer Y on a virtualized list to a full-list index, including rows scrolled out of view. */
export function dropIndexFromPointer(
  scrollTop: number,
  clientY: number,
  listTop: number,
  count: number,
  rowHeight = CHAPTER_ROW_HEIGHT_PX,
) {
  if (count <= 0) return 0;
  const y = scrollTop + (clientY - listTop);
  return Math.max(0, Math.min(count - 1, Math.floor(y / rowHeight)));
}
