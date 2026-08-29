export type ExcerptHint = {
  start?: number;
  end?: number;
  chapterId?: string;
};

export function locateExcerpt(plain: string, excerpt: string, hint?: ExcerptHint): { start: number; end: number } | null {
  const needle = excerpt.trim();
  if (!needle) return null;
  if (
    hint?.start != null
    && hint.end != null
    && hint.start >= 0
    && hint.end <= plain.length
    && hint.end > hint.start
    && plain.slice(hint.start, hint.end) === excerpt
  ) {
    return { start: hint.start, end: hint.end };
  }
  if (hint?.start != null && hint.start >= 0) {
    const fromHint = plain.indexOf(needle, hint.start);
    if (fromHint >= 0) return { start: fromHint, end: fromHint + needle.length };
    const nearby = plain.lastIndexOf(needle, Math.max(0, hint.start));
    if (nearby >= 0) return { start: nearby, end: nearby + needle.length };
  }
  const index = plain.indexOf(needle);
  if (index < 0) return null;
  return { start: index, end: index + needle.length };
}
