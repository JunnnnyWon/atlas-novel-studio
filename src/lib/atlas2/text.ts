// Text utilities: stable short hashes, sentence-level evidence spans,
// and best-effort file extraction (txt / md / docx / pdf / hwpx).

import { inflateRawSync } from "node:zlib";
import {
  extractHwpxText,
  extractPdfText,
  splitWebNovelChapters,
} from "./novel-import";
import type { Source, SourceKind, SourceSpan } from "./types";

export { MANUSCRIPT_FILE_PATTERN } from "./manuscript-formats";
export { extractFailureMessage } from "./novel-import";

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
    // Odd indices are the captured delimiters — flush after them.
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
  return {
    id: input.id,
    label: input.label,
    kind: input.kind,
    text,
    createdAt: input.createdAt,
    spans: makeSpans(input.id, input.ordinal, text),
  };
}

// --- File extraction ---------------------------------------------------------

type ZipEntry = { name: string; body: Buffer };

/** Minimal zip reader supporting stored + deflate entries (enough for .docx). */
function readZip(buffer: Buffer): ZipEntry[] {
  const entries: ZipEntry[] = [];
  let offset = 0;
  while (offset + 4 <= buffer.length) {
    const sig = buffer.readUInt32LE(offset);
    if (sig !== 0x04034b50) break; // stop at first non-local-file header
    const method = buffer.readUInt16LE(offset + 8);
    const compSize = buffer.readUInt32LE(offset + 18);
    const nameLen = buffer.readUInt16LE(offset + 26);
    const extraLen = buffer.readUInt16LE(offset + 28);
    const nameStart = offset + 30;
    const name = buffer.toString("utf8", nameStart, nameStart + nameLen);
    const dataStart = nameStart + nameLen + extraLen;
    const compressed = buffer.subarray(dataStart, dataStart + compSize);
    try {
      const body = method === 0 ? Buffer.from(compressed) : inflateRawSync(compressed);
      entries.push({ name, body });
    } catch {
      // skip unreadable entry
    }
    offset = dataStart + compSize;
    // If sizes were in a data descriptor (compSize 0), we cannot safely continue.
    if (compSize === 0) break;
  }
  return entries;
}

function stripXml(xml: string): string {
  return xml
    .replace(/<\/w:p>/g, "\n")
    .replace(/<w:tab\/>/g, "\t")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export type ExtractResult =
  | { ok: true; kind: SourceKind; text: string }
  | { ok: false; reason: string };

export const MAX_MANUSCRIPT_CHARS = 500_000;

export type ManuscriptSuggestionSource = "markdown-heading" | "filename" | "first-line" | "chapter-heading" | "fallback";

export type ManuscriptTitleSuggestion = {
  suggestedProjectTitle: string;
  suggestedChapterTitle: string;
  suggestionSource: ManuscriptSuggestionSource;
};

function cleanSuggestedTitle(value: string, max = 120) {
  return value
    .replace(/^#{1,6}\s*/, "")
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

function filenameSuggestions(filename: string) {
  const stem = filename.replace(/\.[^.]+$/, "");
  const normalized = cleanSuggestedTitle(stem);
  const match = normalized.match(/^(.*?)\s*((?:제?\s*)?\d+\s*(?:화|장|회))\s*(.*)$/u);
  if (!match) return { project: normalized, chapter: "" };
  const project = cleanSuggestedTitle(match[1]);
  const chapterNumber = cleanSuggestedTitle(match[2]).replace(/\s+/g, "");
  const chapterName = cleanSuggestedTitle(match[3]);
  return {
    project,
    chapter: [chapterNumber, chapterName].filter(Boolean).join(" "),
  };
}

function preferSpacedTitle(compact: string, spaced: string): string {
  if (!compact) return spaced;
  if (!spaced) return compact;
  const compactKey = compact.replace(/\s+/g, "");
  const spacedKey = spaced.replace(/\s+/g, "");
  if (spacedKey.includes(compactKey) || compactKey.includes(spacedKey)) return spaced;
  return compact;
}

export function suggestManuscriptTitles(
  filename: string,
  text: string,
  kind?: SourceKind,
): ManuscriptTitleSuggestion {
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const heading1 = lines.find((line) => /^#\s+\S/.test(line));
  const heading2 = lines.find((line) => /^##\s+\S/.test(line));
  const fromFilename = filenameSuggestions(filename);
  const firstLine = cleanSuggestedTitle(lines[0] || "", 60);
  const split = splitWebNovelChapters(text);

  if ((kind === "md" || /\.(md|markdown)$/i.test(filename)) && (heading1 || heading2)) {
    return {
      suggestedProjectTitle: cleanSuggestedTitle(heading1 || "") || fromFilename.project || firstLine || "새 작품",
      suggestedChapterTitle: cleanSuggestedTitle(heading2 || "") || fromFilename.chapter || "1화",
      suggestionSource: "markdown-heading",
    };
  }
  if (split.foundHeadings || split.workTitle) {
    return {
      suggestedProjectTitle: preferSpacedTitle(split.workTitle, fromFilename.project) || firstLine || "새 작품",
      suggestedChapterTitle: split.chapters[0]?.title || fromFilename.chapter || "1화",
      suggestionSource: "chapter-heading",
    };
  }
  if (fromFilename.project && fromFilename.chapter) {
    return {
      suggestedProjectTitle: fromFilename.project,
      suggestedChapterTitle: fromFilename.chapter,
      suggestionSource: "filename",
    };
  }
  if (firstLine && firstLine.length <= 60) {
    return {
      suggestedProjectTitle: firstLine,
      suggestedChapterTitle: fromFilename.chapter || "1화",
      suggestionSource: "first-line",
    };
  }
  if (fromFilename.project) {
    return {
      suggestedProjectTitle: fromFilename.project,
      suggestedChapterTitle: fromFilename.chapter || "1화",
      suggestionSource: "filename",
    };
  }
  return {
    suggestedProjectTitle: "새 작품",
    suggestedChapterTitle: "1화",
    suggestionSource: "fallback",
  };
}

export function extractFile(filename: string, buffer: Buffer): ExtractResult {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".txt")) return { ok: true, kind: "txt", text: buffer.toString("utf8") };
  if (lower.endsWith(".md") || lower.endsWith(".markdown"))
    return { ok: true, kind: "md", text: buffer.toString("utf8") };
  if (lower.endsWith(".docx")) {
    const entries = readZip(buffer);
    const doc = entries.find((e) => e.name === "word/document.xml");
    if (!doc) return { ok: false, reason: "docx-no-document-xml" };
    const text = stripXml(doc.body.toString("utf8"));
    if (!text.trim()) return { ok: false, reason: "docx-empty" };
    return { ok: true, kind: "docx", text };
  }
  if (lower.endsWith(".hwpx")) return extractHwpxText(buffer);
  if (lower.endsWith(".hwp")) return { ok: false, reason: "unsupported-hwp" };
  if (lower.endsWith(".pdf")) return extractPdfText(buffer);
  // Fallback: treat as UTF-8 text.
  const text = buffer.toString("utf8");
  if (/�/.test(text.slice(0, 200))) return { ok: false, reason: "not-text" };
  return { ok: true, kind: "txt", text };
}
