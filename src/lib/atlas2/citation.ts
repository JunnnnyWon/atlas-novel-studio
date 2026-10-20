import type { Source, SourceSpan } from "./types";

export type SpanIndex = Map<string, { span: SourceSpan; label: string; source: Source }>;

export function buildSpanIndex(sources: Source[]): SpanIndex {
  const index: SpanIndex = new Map();
  for (const source of sources) {
    for (const span of source.spans) index.set(span.id, { span, label: source.label, source });
  }
  return index;
}

export function paragraphIndexAt(text: string, offset: number): number | null {
  if (!text || offset < 0) return null;
  const prefix = text.slice(0, Math.min(offset, text.length));
  const blankCount = (text.match(/\n\n+/g) || []).length;
  const parts = prefix.split(blankCount > 0 ? /\n\n+/ : /\n+/);
  return Math.max(1, parts.length);
}

function chapterishLabel(label: string): string | null {
  const analyzed = label.match(/^(.+?)\s*·\s*분석본/);
  if (analyzed) return analyzed[1].trim();
  if (/^\d+\s*화/.test(label)) return label.split("·")[0].trim();
  return null;
}

export function formatSourceCitation(input: {
  label: string;
  start: number;
  end: number;
  sourceText?: string;
}): string {
  const title = chapterishLabel(input.label);
  if (input.label === "작품 개요") return "개요";
  if (input.label === "장편 요약") return "회차 요약";
  const para = input.sourceText ? paragraphIndexAt(input.sourceText, input.start) : null;
  if (title && para) return `${title} · ${para}번째 문단`;
  if (title) return title;
  const label = input.label.length > 16 ? `${input.label.slice(0, 15)}…` : input.label;
  return `${label} · ${input.start + 1}~${input.end}번째 글자`;
}

export function sourceRef(index: SpanIndex, spanId: string): string {
  const hit = index.get(spanId);
  if (!hit) return "원문";
  return formatSourceCitation({
    label: hit.label,
    start: hit.span.start,
    end: hit.span.end,
    sourceText: hit.source.text,
  });
}

/** Raw span ids ("SRC1·55-77·418a") are internal; anything else in `ref` is writer-facing. */
export function isReadableCitationRef(ref: string | undefined): boolean {
  return Boolean(ref && ref.trim() && !/^SRC\d+·/.test(ref) && !/^canon·/.test(ref));
}
