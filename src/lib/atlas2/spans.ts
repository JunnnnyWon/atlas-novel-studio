import type { Source, SourceKind, SourceSpan } from "./types";

export function shortHash(value: string): string {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, "0").slice(0, 4);
}

/** Stable per-source ordinal so span ids do not collide after a source is deleted. */
export function sourceOrdinalFromId(id: string): number {
  let hash = 2166136261;
  for (let index = 0; index < id.length; index += 1) {
    hash ^= id.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) + 1;
}

const SENTENCE_BREAK = /([.!?。？！…]+|\n+)/;

/** Split text into sentence spans while preserving character offsets. */
export function makeSpans(sourceId: string, sourceOrdinal: number, text: string): SourceSpan[] {
  const spans: SourceSpan[] = [];
  const parts = text.split(SENTENCE_BREAK);
  let cursor = 0;
  let index = 0;
  let buffer = "";
  let bufferStart = 0;

  const flush = () => {
    const trimmed = buffer.trim();
    if (trimmed.length >= 2) {
      const leading = buffer.length - buffer.trimStart().length;
      const start = bufferStart + leading;
      const end = start + trimmed.length;
      const h = shortHash(trimmed);
      spans.push({
        id: `SRC${sourceOrdinal}·${start}-${end}·${h}`,
        sourceId,
        index,
        start,
        end,
        text: trimmed,
        hash: h,
      });
      index += 1;
    }
    buffer = "";
  };

  for (let p = 0; p < parts.length; p += 1) {
    const chunk = parts[p];
    if (chunk === undefined) continue;
    if (buffer === "") bufferStart = cursor;
    buffer += chunk;
    cursor += chunk.length;
    if (p % 2 === 1) flush();
  }
  if (buffer.trim().length) flush();

  return spans;
}

export function buildSource(input: {
  id: string;
  ordinal: number;
  label: string;
  kind: SourceKind;
  text: string;
  createdAt: number;
}): Source {
  const text = input.text.replace(/\r\n/g, "\n");
  const lineageKey = input.kind === "manuscript" ? `upload:${input.id}` : `upload:${input.id}`;
  return {
    id: input.id,
    lineageKey,
    label: input.label,
    kind: input.kind,
    text,
    state: "active",
    createdAt: input.createdAt,
    spans: makeSpans(input.id, input.ordinal, text),
  };
}
