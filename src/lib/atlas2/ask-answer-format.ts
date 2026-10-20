export type AskSpan =
  | { type: "text"; text: string }
  | { type: "strong"; text: string }
  | { type: "em"; text: string }
  | { type: "code"; text: string };

export type AskBlock =
  | { type: "heading"; text: string }
  | { type: "paragraph"; spans: AskSpan[] }
  | { type: "list"; items: AskSpan[][]; ordered?: boolean };

const INLINE_MARK = /(\*\*\*[^*]+?\*\*\*|\*\*[^*]+?\*\*|__[^_]+?__|\*[^*\s][^*]*?\*|`[^`]+?`)/g;
/** Markers left over after parsing (unclosed or nested) must not reach the writer. */
const STRAY_MARK = /\*\*+|__+|`+/g;

/** Plain text for surfaces that do not render formatting (titles, summaries, inserted text). */
export function stripInlineMarkdown(raw: string | null | undefined): string {
  if (!raw) return "";
  return raw
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/\*\*\*([^*]+?)\*\*\*/g, "$1")
    .replace(/\*\*([^*]+?)\*\*/g, "$1")
    .replace(/__([^_]+?)__/g, "$1")
    .replace(/`([^`]+?)`/g, "$1")
    .replace(/(^|[^*])\*([^*\s][^*]*?)\*(?!\*)/g, "$1$2")
    .replace(STRAY_MARK, "");
}
const SENTENCE_BREAK = /(다\.|요\.|까\?|니다\.|습니다\.|[.!?])\s+/g;

export function loosenAskAnswer(raw: string): string {
  const text = raw.replace(/\r\n/g, "\n").trim();
  if (!text) return "";
  if (/\n/.test(text)) return text;
  return text.replace(SENTENCE_BREAK, "$1\n\n");
}

export function parseAskSpans(text: string): AskSpan[] {
  const spans: AskSpan[] = [];
  let cursor = 0;
  for (const match of text.matchAll(INLINE_MARK)) {
    const index = match.index ?? 0;
    if (index > cursor) spans.push({ type: "text", text: text.slice(cursor, index) });
    const token = match[0];
    if (token.startsWith("***")) spans.push({ type: "strong", text: token.slice(3, -3) });
    else if (token.startsWith("**") || token.startsWith("__")) spans.push({ type: "strong", text: token.slice(2, -2) });
    else if (token.startsWith("`")) spans.push({ type: "code", text: token.slice(1, -1) });
    else spans.push({ type: "em", text: token.slice(1, -1) });
    cursor = index + token.length;
  }
  if (cursor < text.length) spans.push({ type: "text", text: text.slice(cursor) });
  const cleaned = spans
    .map((span) => (span.type === "text" ? { ...span, text: span.text.replace(STRAY_MARK, "") } : span))
    .filter((span) => span.text.length > 0);
  return cleaned.length ? cleaned : [{ type: "text", text: text.replace(STRAY_MARK, "") }];
}

function isListLine(line: string) {
  return /^(?:[-*•]|\d{1,2}[.)])\s+/.test(line);
}

function isHeadingLine(line: string) {
  return /^#{1,6}\s+\S/.test(line);
}

const LIST_MARK = /^(?:[-*•]|\d{1,2}[.)])\s+/;
const HEADING_MARK = /^#{1,6}\s+/;

export function formatAskAnswer(raw: string): AskBlock[] {
  const text = loosenAskAnswer(raw);
  if (!text) return [];
  const chunks = text.split(/\n{2,}/).map((chunk) => chunk.trim()).filter(Boolean);
  const blocks: AskBlock[] = [];
  for (const chunk of chunks) {
    const lines = chunk.split("\n").map((line) => line.trim()).filter(Boolean);
    if (lines.length === 1 && isHeadingLine(lines[0])) {
      blocks.push({ type: "heading", text: stripInlineMarkdown(lines[0].replace(HEADING_MARK, "")) });
      continue;
    }
    if (lines.length > 0 && lines.every(isListLine)) {
      blocks.push({
        type: "list",
        items: lines.map((line) => parseAskSpans(line.replace(LIST_MARK, ""))),
        ...(lines.every((line) => /^\d{1,2}[.)]\s+/.test(line)) ? { ordered: true } : {}),
      });
      continue;
    }
    const heading = lines[0] && isHeadingLine(lines[0]) ? lines.shift() : null;
    if (heading) blocks.push({ type: "heading", text: stripInlineMarkdown(heading.replace(HEADING_MARK, "")) });
    const rest = lines.map((line) => line.replace(/^>\s?/, "")).join(" ").trim();
    if (rest) blocks.push({ type: "paragraph", spans: parseAskSpans(rest) });
  }
  return blocks;
}
