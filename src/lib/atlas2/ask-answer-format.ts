export type AskSpan =
  | { type: "text"; text: string }
  | { type: "strong"; text: string }
  | { type: "em"; text: string }
  | { type: "code"; text: string };

export type AskBlock =
  | { type: "heading"; text: string }
  | { type: "paragraph"; spans: AskSpan[] }
  | { type: "list"; items: AskSpan[][] };

const INLINE_MARK = /(\*\*[^*]+?\*\*|\*[^*]+?\*|`[^`]+?`)/g;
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
    if (token.startsWith("**")) spans.push({ type: "strong", text: token.slice(2, -2) });
    else if (token.startsWith("`")) spans.push({ type: "code", text: token.slice(1, -1) });
    else spans.push({ type: "em", text: token.slice(1, -1) });
    cursor = index + token.length;
  }
  if (cursor < text.length) spans.push({ type: "text", text: text.slice(cursor) });
  return spans.length ? spans : [{ type: "text", text }];
}

function isListLine(line: string) {
  return /^[-*]\s+/.test(line);
}

function isHeadingLine(line: string) {
  return /^#{1,3}\s+\S/.test(line);
}

export function formatAskAnswer(raw: string): AskBlock[] {
  const text = loosenAskAnswer(raw);
  if (!text) return [];
  const chunks = text.split(/\n{2,}/).map((chunk) => chunk.trim()).filter(Boolean);
  const blocks: AskBlock[] = [];
  for (const chunk of chunks) {
    const lines = chunk.split("\n").map((line) => line.trim()).filter(Boolean);
    if (lines.length === 1 && isHeadingLine(lines[0])) {
      blocks.push({ type: "heading", text: lines[0].replace(/^#{1,3}\s+/, "") });
      continue;
    }
    if (lines.length > 0 && lines.every(isListLine)) {
      blocks.push({
        type: "list",
        items: lines.map((line) => parseAskSpans(line.replace(/^[-*]\s+/, ""))),
      });
      continue;
    }
    const heading = lines[0] && isHeadingLine(lines[0]) ? lines.shift() : null;
    if (heading) blocks.push({ type: "heading", text: heading.replace(/^#{1,3}\s+/, "") });
    const rest = lines.join(" ").trim();
    if (rest) blocks.push({ type: "paragraph", spans: parseAskSpans(rest) });
  }
  return blocks;
}
