export type ReviewChunk = {
  index: number;
  start: number;
  end: number;
  text: string;
};

const DEFAULT_MAX = 6_000;
const DEFAULT_OVERLAP = 400;

function paragraphRanges(text: string): Array<{ start: number; end: number }> {
  const ranges: Array<{ start: number; end: number }> = [];
  const parts = text.split(/(\n\n+)/);
  let cursor = 0;
  for (const part of parts) {
    if (!part) continue;
    if (/^\n+$/.test(part)) {
      cursor += part.length;
      continue;
    }
    ranges.push({ start: cursor, end: cursor + part.length });
    cursor += part.length;
  }
  if (ranges.length === 0 && text.length > 0) ranges.push({ start: 0, end: text.length });
  return ranges;
}

function hardSplit(text: string, start: number, end: number, maxChars: number, overlap: number): ReviewChunk[] {
  const chunks: ReviewChunk[] = [];
  let cursor = start;
  while (cursor < end) {
    const sliceEnd = Math.min(end, cursor + maxChars);
    chunks.push({ index: 0, start: cursor, end: sliceEnd, text: text.slice(cursor, sliceEnd) });
    if (sliceEnd >= end) break;
    cursor = Math.max(cursor + 1, sliceEnd - overlap);
  }
  return chunks;
}

export function splitReviewChunks(
  text: string,
  maxChars = DEFAULT_MAX,
  overlap = DEFAULT_OVERLAP,
): ReviewChunk[] {
  const boundedOverlap = Math.min(500, Math.max(300, overlap));
  if (text.length === 0) return [];
  if (text.length <= maxChars) return [{ index: 0, start: 0, end: text.length, text }];

  const packed: Array<{ start: number; end: number }> = [];
  let currentStart = 0;
  let currentEnd = 0;
  for (const range of paragraphRanges(text)) {
    if (range.end - range.start > maxChars) {
      if (currentEnd > currentStart) packed.push({ start: currentStart, end: currentEnd });
      packed.push(...hardSplit(text, range.start, range.end, maxChars, boundedOverlap).map((chunk) => ({
        start: chunk.start,
        end: chunk.end,
      })));
      currentStart = range.end;
      currentEnd = range.end;
      continue;
    }
    if (currentEnd === currentStart) {
      currentStart = range.start;
      currentEnd = range.end;
      continue;
    }
    if (range.end - currentStart <= maxChars) {
      currentEnd = range.end;
      continue;
    }
    packed.push({ start: currentStart, end: currentEnd });
    const overlapStart = Math.max(currentStart, currentEnd - boundedOverlap);
    currentStart = Math.min(overlapStart, range.start);
    currentEnd = range.end;
  }
  if (currentEnd > currentStart) packed.push({ start: currentStart, end: currentEnd });

  return packed.map((range, index) => ({
    index,
    start: range.start,
    end: range.end,
    text: text.slice(range.start, range.end),
  }));
}

export function mergeReviewedCoverage(chunks: Array<{ start: number; end: number; ok: boolean }>, totalCharacters: number) {
  const covered = new Array<boolean>(totalCharacters).fill(false);
  const failedRanges: Array<{ start: number; end: number; reason: string }> = [];
  for (const chunk of chunks) {
    if (!chunk.ok) {
      failedRanges.push({ start: chunk.start, end: chunk.end, reason: "chunk-failed" });
      continue;
    }
    for (let index = chunk.start; index < Math.min(chunk.end, totalCharacters); index += 1) {
      covered[index] = true;
    }
  }
  const reviewedCharacters = covered.filter(Boolean).length;
  return { reviewedCharacters, failedRanges };
}

export function dedupeReviewIssues<T extends { title: string; excerpt?: string; detail: string }>(issues: T[]): T[] {
  const seen = new Set<string>();
  const result: T[] = [];
  for (const issue of issues) {
    const key = `${issue.title}\0${(issue.excerpt || issue.detail).slice(0, 80)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(issue);
  }
  return result;
}
