import { isChapterBodyLoaded } from "./project-view";
import type { ManuscriptChapter, ManuscriptRichContent } from "./types";

/**
 * The chapter body that is actually loaded into the editor.
 *
 * Chapter lists arrive as stubs (no `content`). The editor must only compare
 * and autosave against a body it really loaded; otherwise an empty editor looks
 * "changed" (`"" !== undefined`) and autosave overwrites the real manuscript.
 */
export type EditorBaseline = {
  chapterId: string;
  title: string;
  content: string;
  contentRich: ManuscriptRichContent | null;
};

export function richContentEqual(
  a: ManuscriptRichContent | null | undefined,
  b: ManuscriptRichContent | null | undefined,
): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

/** Baseline for a chapter whose body is loaded, or null for a stub. */
export function baselineFromChapter(chapter: ManuscriptChapter | null | undefined): EditorBaseline | null {
  if (!chapter || !isChapterBodyLoaded(chapter)) return null;
  return {
    chapterId: chapter.id,
    title: chapter.title,
    content: chapter.content ?? "",
    contentRich: chapter.contentRich ?? null,
  };
}

/**
 * Whether the editor holds unsaved edits for the active chapter.
 *
 * - No body loaded into the editor for this chapter -> never dirty (nothing to save).
 * - Active chapter body is in project state -> compare against it (previous behaviour).
 * - Active chapter was unloaded to a stub (another chapter's body arrived) ->
 *   compare against the body the editor loaded, so real edits still save and
 *   untouched text does not.
 */
export function isManuscriptDirty(input: {
  active: ManuscriptChapter | null | undefined;
  baseline: EditorBaseline | null;
  title: string;
  content: string;
  contentRich: ManuscriptRichContent | null;
}): boolean {
  const { active, baseline } = input;
  if (!active || !baseline || baseline.chapterId !== active.id) return false;
  const reference = isChapterBodyLoaded(active)
    ? { title: active.title, content: active.content, contentRich: active.contentRich ?? null }
    : baseline;
  return input.title !== reference.title
    || input.content !== reference.content
    || !richContentEqual(input.contentRich, reference.contentRich);
}

export type ChapterSwitchDecision =
  /** No chapter to show; clear the editor. */
  | "clear"
  /** The requested chapter is already loaded in the editor. */
  | "keep"
  /** The requested chapter's body has not arrived yet; keep the current chapter. */
  | "wait"
  /** A conflict dialog is open; do not switch. */
  | "blocked"
  /** Save pending edits (if any), then load the requested chapter. */
  | "load";

export function decideChapterSwitch(input: {
  next: ManuscriptChapter | null;
  activeId: string;
  baseline: EditorBaseline | null;
  conflict: boolean;
}): ChapterSwitchDecision {
  const { next } = input;
  if (!next) return input.activeId ? "clear" : "keep";
  if (next.id === input.activeId && input.baseline?.chapterId === next.id) return "keep";
  if (!isChapterBodyLoaded(next)) return "wait";
  if (input.conflict) return "blocked";
  return "load";
}
