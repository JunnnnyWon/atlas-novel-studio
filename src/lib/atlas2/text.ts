// Text utilities: stable short hashes, sentence-level evidence spans,
// and best-effort file extraction (txt / md / docx / pdf / hwpx).

import {
  extractDocxText,
  extractHwpxText,
  extractPdfText,
  leadingEpisodeHeading,
  workTitleFromPreamble,
} from "./novel-import";
import type { SourceKind } from "./types";

export { MANUSCRIPT_FILE_PATTERN } from "./manuscript-formats";
export { extractFailureMessage } from "./novel-import";
export { buildSource, makeSpans, shortHash, sourceOrdinalFromId } from "./spans";

// --- File extraction ---------------------------------------------------------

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
  const leading = leadingEpisodeHeading(text);

  if ((kind === "md" || /\.(md|markdown)$/i.test(filename)) && (heading1 || heading2)) {
    return {
      suggestedProjectTitle: cleanSuggestedTitle(heading1 || "") || fromFilename.project || firstLine || "새 작품",
      suggestedChapterTitle: cleanSuggestedTitle(heading2 || "") || fromFilename.chapter || "1화",
      suggestionSource: "markdown-heading",
    };
  }
  if (leading) {
    const workTitle = workTitleFromPreamble(leading.preamble);
    return {
      // The first line is the episode heading itself when there is no preamble;
      // never offer "제 1화" as the work title.
      suggestedProjectTitle: preferSpacedTitle(workTitle, fromFilename.project)
        || (leading.preamble ? firstLine : "")
        || "새 작품",
      suggestedChapterTitle: leading.label || fromFilename.chapter || "1화",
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

/** UTF-8 text without the byte-order mark some Windows editors prepend. */
function utf8Text(buffer: Buffer): string {
  return buffer.toString("utf8").replace(/^\uFEFF/, "");
}

export function extractFile(filename: string, buffer: Buffer): ExtractResult {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".txt")) return { ok: true, kind: "txt", text: utf8Text(buffer) };
  if (lower.endsWith(".md") || lower.endsWith(".markdown"))
    return { ok: true, kind: "md", text: utf8Text(buffer) };
  if (lower.endsWith(".docx")) return extractDocxText(buffer);
  if (lower.endsWith(".hwpx")) return extractHwpxText(buffer);
  if (lower.endsWith(".hwp")) return { ok: false, reason: "unsupported-hwp" };
  if (lower.endsWith(".pdf")) return extractPdfText(buffer);
  // Fallback: treat as UTF-8 text.
  const text = utf8Text(buffer);
  if (/�/.test(text.slice(0, 200))) return { ok: false, reason: "not-text" };
  return { ok: true, kind: "txt", text };
}
