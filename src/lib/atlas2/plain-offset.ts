import type { Node as PmNode } from "@tiptap/pm/model";

/**
 * Map offsets in `editor.getText({ blockSeparator })` back to document positions.
 * Mirrors ProseMirror's textBetween: one separator before every textblock except
 * the first, hard breaks count as one character.
 */
export function plainRangeToDocRange(
  doc: PmNode,
  start: number,
  end: number,
  blockSeparator = "\n",
): { from: number; to: number } | null {
  if (start < 0 || end < start) return null;
  let counted = 0;
  let first = true;
  let from: number | null = null;
  let to: number | null = null;
  doc.descendants((node, pos) => {
    if (from !== null && to !== null) return false;
    if (node.isTextblock) {
      if (first) first = false;
      else counted += blockSeparator.length;
      if (node.content.size === 0) {
        if (from === null && start === counted) from = pos + 1;
        if (from !== null && to === null && end === counted) to = pos + 1;
      }
      return true;
    }
    if (node.isText) {
      const length = node.text?.length || 0;
      if (from === null && start >= counted && start < counted + length) from = pos + (start - counted);
      if (from !== null && to === null && end >= counted && end <= counted + length) to = pos + (end - counted);
      counted += length;
      return false;
    }
    if (node.type.name === "hardBreak") {
      if (from === null && start === counted) from = pos;
      counted += 1;
      if (from !== null && to === null && end === counted) to = pos + 1;
    }
    return true;
  });
  if (from === null) return null;
  return { from, to: to ?? from + (end - start) };
}
