import type { EvidenceSpan } from "./atlas-data";

export type EvidenceRightsStatus = EvidenceSpan["rightsStatus"];

export function stableAtlasId(prefix: string, value: string): string {
  let hash = 0;
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 31 + value.charCodeAt(index)) >>> 0;
  }
  return `${prefix}-${hash.toString(36)}`;
}

function stableHash(value: string): string {
  let left = 0x811c9dc5;
  let right = 0x45d9f3b;

  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    left = Math.imul(left ^ code, 16777619) >>> 0;
    right = Math.imul(right + code, 2654435761) >>> 0;
  }

  return `sha256:${left.toString(16).padStart(8, "0")}${right.toString(16).padStart(8, "0")}`;
}

function summarizeSpan(text: string): string {
  return text.length > 80 ? `${text.slice(0, 77)}...` : text;
}

export function createEvidenceSpans(input: {
  sourceId: string;
  text: string;
  rightsStatus: EvidenceRightsStatus;
}): EvidenceSpan[] {
  const matches = Array.from(input.text.matchAll(/[^.!?。？！\n]+/gu));
  const spans = matches
    .map((match) => {
      const raw = match[0] ?? "";
      const leadingWhitespace = raw.match(/^\s*/)?.[0].length ?? 0;
      const trailingWhitespace = raw.match(/\s*$/)?.[0].length ?? 0;
      const text = raw.trim();
      const matchStart = match.index ?? 0;
      const startOffset = matchStart + leadingWhitespace;
      const endOffset = matchStart + raw.length - trailingWhitespace;

      if (!text) return undefined;

      return {
        id: stableAtlasId("span", `${input.sourceId}:${startOffset}:${endOffset}:${text}`),
        sourceId: input.sourceId,
        startOffset,
        endOffset,
        hash: stableHash(`${input.sourceId}:${startOffset}:${endOffset}:${text}`),
        summary: summarizeSpan(text),
        text,
        rightsStatus: input.rightsStatus
      };
    })
    .filter((span): span is EvidenceSpan => Boolean(span));

  if (spans.length > 0) return spans;

  const text = input.text.trim();
  if (!text) return [];

  return [
    {
      id: stableAtlasId("span", `${input.sourceId}:0:${text.length}:${text}`),
      sourceId: input.sourceId,
      startOffset: 0,
      endOffset: text.length,
      hash: stableHash(`${input.sourceId}:0:${text.length}:${text}`),
      summary: summarizeSpan(text),
      text,
      rightsStatus: input.rightsStatus
    }
  ];
}
