import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HWP_SAVE_AS_HWPX_GUIDE } from "./manuscript-formats";
import type { SourceKind } from "./types";
import { decodeXmlEntities, readZip } from "./zip";

export type NovelExtractResult =
  | { ok: true; kind: SourceKind; text: string }
  | { ok: false; reason: string };

/** Strict `N화` line used only to keep PDF reflow from gluing a heading onto prose. */
const PDF_CHAPTER_LINE = /^#?\s*\d+\s*화\s*$/;
const SENTENCE_END = /(?:[.!?…]|[다요까죠네]\s*[.!?]|[”’"'」])\s*$/;
const NEW_BLOCK = /^(?:#?\s*\d+\s*화\s*$|\[SYSTEM\]|[“"『「]|[-–—]\s|▶|\d+\.\s)/;

// --- PDF ---------------------------------------------------------------------

function openAngle(value: string): boolean {
  return (value.match(/</g) || []).length > (value.match(/>/g) || []).length;
}

function isCompleteLine(line: string): boolean {
  const value = line.trim();
  if (!value) return true;
  if (PDF_CHAPTER_LINE.test(value)) return true;
  if (value.startsWith("<") && value.endsWith(">")) return true;
  if (openAngle(value)) return false;
  return SENTENCE_END.test(value);
}

const HANGUL_WORD_END = /(?:은|는|이|가|을|를|의|에|로|와|과|도|만|께|부터|까지|이다|했다|한다)$/;

function joinWrappedLines(left: string, right: string): string {
  const leftEnd = left[left.length - 1] || "";
  const rightStart = right[0] || "";
  if (/[A-Za-z0-9]/.test(leftEnd) && /[A-Za-z0-9]/.test(rightStart)) return `${left} ${right}`;
  if (/[가-힣]/.test(leftEnd) && /[가-힣]/.test(rightStart) && HANGUL_WORD_END.test(left)) {
    return `${left} ${right}`;
  }
  return `${left}${right}`;
}

/** Rebuild paragraphs from phone-layout pdftotext (visual wraps, blank page breaks). */
export function repairPdfNovelText(text: string): string {
  const lines = text
    .replace(/\f/g, "\n")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  const paragraphs: string[] = [];
  let buffer = "";

  const flush = () => {
    const value = buffer.trim();
    if (value) paragraphs.push(value);
    buffer = "";
  };

  for (const line of lines) {
    if (!buffer) {
      buffer = line;
      continue;
    }
    if (PDF_CHAPTER_LINE.test(buffer) || PDF_CHAPTER_LINE.test(line)) {
      flush();
      buffer = line;
      continue;
    }
    if (openAngle(buffer)) {
      buffer = joinWrappedLines(buffer, line);
      continue;
    }
    if (NEW_BLOCK.test(line) && !openAngle(buffer)) {
      flush();
      buffer = line;
      continue;
    }
    if (!isCompleteLine(buffer)) {
      buffer = joinWrappedLines(buffer, line);
      continue;
    }
    flush();
    buffer = line;
  }
  flush();

  return paragraphs
    .join("\n\n")
    .replace(/([^\n])(\[SYSTEM\])/g, "$1\n\n$2")
    .replace(/(\])\s*([“"『「])/g, "$1\n\n$2")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// --- XML text extraction (HWPX / DOCX) ---------------------------------------

const XML_TOKEN = /<[^>]*>|[^<]+/g;

function tagName(token: string): { name: string; closing: boolean; selfClosing: boolean } {
  const match = token.match(/^<\s*(\/)?\s*([A-Za-z_][\w:.-]*)/);
  if (!match) return { name: "", closing: false, selfClosing: false };
  return { name: match[2].toLowerCase(), closing: Boolean(match[1]), selfClosing: /\/\s*>$/.test(token) };
}

function tidyParagraph(value: string): string {
  // Keep leading indentation (writers indent with spaces); drop trailing blanks.
  return value
    .split("\n")
    .map((line) => line.replace(/[ \u3000]+$/g, ""))
    .join("\n")
    .replace(/^\n+|\n+$/g, "");
}

type XmlTextDialect = {
  paragraph: string;
  /** Run container; break/tab/space markers only count inside it (DOCX also uses w:tab in tab stops). */
  run: string;
  text: string;
  lineBreaks: Set<string>;
  tabs: Set<string>;
  spaces: Set<string>;
  /** Containers whose content is not body text (headers, footers, footnotes, field codes, duplicates). */
  skip: Set<string>;
};

const HWPX_DIALECT: XmlTextDialect = {
  paragraph: "hp:p",
  run: "hp:run",
  text: "hp:t",
  lineBreaks: new Set(["hp:linebreak"]),
  tabs: new Set(["hp:tab"]),
  spaces: new Set(["hp:fwspace", "hp:nbspace"]),
  skip: new Set(["hp:header", "hp:footer", "hp:footnote", "hp:endnote"]),
};

const DOCX_DIALECT: XmlTextDialect = {
  paragraph: "w:p",
  run: "w:r",
  text: "w:t",
  lineBreaks: new Set(["w:br", "w:cr"]),
  tabs: new Set(["w:tab"]),
  spaces: new Set(),
  // mc:fallback repeats text-box content already present in mc:choice.
  skip: new Set(["w:instrtext", "w:deltext", "mc:fallback"]),
};

/**
 * Walk XML tokens and emit one entry per paragraph. Nested paragraphs (table
 * cells, text boxes) become their own paragraphs instead of being glued onto
 * the outer one, and line breaks / tabs inside a paragraph are preserved.
 */
function xmlParagraphs(xml: string, dialect: XmlTextDialect): string[] {
  const paragraphs: string[] = [];
  const stack: string[] = [];
  let skipDepth = 0;
  let inText = 0;
  let inRun = 0;

  const current = () => stack.length - 1;
  const flushTop = () => {
    if (!stack.length) return;
    const value = tidyParagraph(stack[current()]);
    if (value.trim()) paragraphs.push(value);
    stack[current()] = "";
  };
  const append = (value: string) => {
    if (!stack.length || skipDepth > 0) return;
    stack[current()] += value;
  };

  for (const token of xml.match(XML_TOKEN) || []) {
    if (token[0] !== "<") {
      if (inText > 0) append(decodeXmlEntities(token).replace(/[\r\n]+/g, ""));
      continue;
    }
    if (token.startsWith("<?") || token.startsWith("<!")) continue;
    const { name, closing, selfClosing } = tagName(token);
    if (!name) continue;

    if (dialect.skip.has(name)) {
      if (!selfClosing) skipDepth += closing ? -1 : 1;
      if (skipDepth < 0) skipDepth = 0;
      continue;
    }
    if (name === dialect.paragraph) {
      if (closing) {
        flushTop();
        stack.pop();
      } else if (!selfClosing) {
        // A paragraph inside a paragraph (table cell, text box): emit what the
        // outer paragraph collected so far, then collect the inner one alone.
        if (skipDepth === 0) flushTop();
        stack.push("");
      }
      continue;
    }
    if (name === dialect.text) {
      if (!selfClosing) inText += closing ? -1 : 1;
      if (inText < 0) inText = 0;
      continue;
    }
    if (name === dialect.run) {
      if (!selfClosing) inRun += closing ? -1 : 1;
      if (inRun < 0) inRun = 0;
      continue;
    }
    if (closing || inRun === 0) continue;
    if (dialect.lineBreaks.has(name)) append("\n");
    else if (dialect.tabs.has(name)) append("\t");
    else if (dialect.spaces.has(name)) append(" ");
  }
  while (stack.length) {
    flushTop();
    stack.pop();
  }
  return paragraphs;
}

export function hwpxXmlToText(xml: string): string {
  return xmlParagraphs(xml, HWPX_DIALECT).join("\n\n");
}

export function docxXmlToText(xml: string): string {
  return xmlParagraphs(xml, DOCX_DIALECT).join("\n");
}

export function extractHwpxText(buffer: Buffer): NovelExtractResult {
  const sections = readZip(buffer)
    .filter((entry) => /(^|\/)Contents\/section\d+\.xml$/i.test(entry.name))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  if (!sections.length) return { ok: false, reason: "hwpx-no-section" };
  const text = sections.map((entry) => hwpxXmlToText(entry.body.toString("utf8"))).filter(Boolean).join("\n\n").trim();
  if (!text) return { ok: false, reason: "hwpx-empty" };
  return { ok: true, kind: "hwpx", text };
}

export function extractDocxText(buffer: Buffer): NovelExtractResult {
  const doc = readZip(buffer).find((entry) => entry.name === "word/document.xml");
  if (!doc) return { ok: false, reason: "docx-no-document-xml" };
  const text = docxXmlToText(doc.body.toString("utf8")).trim();
  if (!text) return { ok: false, reason: "docx-empty" };
  return { ok: true, kind: "docx", text };
}

function pdfToTextCandidates(): string[] {
  return [
    process.env.ATLAS_PDFTOTEXT_BIN,
    "pdftotext",
    "/opt/homebrew/bin/pdftotext",
    "/usr/bin/pdftotext",
  ].filter((value): value is string => Boolean(value));
}

export function resolvePdfToTextBin(): string | null {
  const seen = new Set<string>();
  for (const bin of pdfToTextCandidates()) {
    if (seen.has(bin)) continue;
    seen.add(bin);
    const probe = spawnSync(bin, ["-v"], { encoding: "utf8" });
    if (probe.error) continue;
    return bin;
  }
  return null;
}

export function extractPdfText(buffer: Buffer): NovelExtractResult {
  const bin = resolvePdfToTextBin();
  if (!bin) return { ok: false, reason: "pdf-tool-missing" };
  const dir = mkdtempSync(join(tmpdir(), "atlas-pdf-"));
  const pdfPath = join(dir, "in.pdf");
  const txtPath = join(dir, "out.txt");
  try {
    writeFileSync(pdfPath, buffer);
    const result = spawnSync(bin, ["-enc", "UTF-8", "-nopgbrk", pdfPath, txtPath], {
      encoding: "utf8",
      timeout: 60_000,
    });
    if (result.status !== 0) return { ok: false, reason: "pdf-extract-failed" };
    const raw = readFileSync(txtPath, "utf8");
    const text = repairPdfNovelText(raw);
    if (!text.trim()) return { ok: false, reason: "pdf-empty" };
    return { ok: true, kind: "pdf", text };
  } catch {
    return { ok: false, reason: "pdf-extract-failed" };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export {
  findEpisodeHeadings,
  leadingEpisodeHeading,
  LONG_SINGLE_CHAPTER_CHARS,
  manuscriptPreviewWarnings,
  multiEpisodeNotice,
  parseEpisodeHeading,
  workTitleFromPreamble,
  type EpisodeHeading,
} from "./episode-headings";

export function extractFailureMessage(reason: string): string {
  const messages: Record<string, string> = {
    "docx-no-document-xml": "DOCX 문서 구조를 읽지 못했습니다.",
    "docx-empty": "DOCX에서 원고 본문을 찾지 못했습니다.",
    "not-text": "텍스트로 읽을 수 없는 파일입니다.",
    "pdf-tool-missing": "PDF를 읽으려면 서버에 pdftotext가 필요합니다. HWPX나 TXT로 올려 주세요.",
    "pdf-extract-failed": "PDF에서 원고를 읽지 못했습니다.",
    "pdf-empty": "PDF에서 원고 본문을 찾지 못했습니다.",
    "hwpx-no-section": "HWPX 문서 구조를 읽지 못했습니다.",
    "hwpx-empty": "HWPX에서 원고 본문을 찾지 못했습니다.",
    "unsupported-hwp": HWP_SAVE_AS_HWPX_GUIDE,
    "unsupported-binary": "이 파일 형식은 지원하지 않습니다. TXT, MD, DOCX, PDF, HWPX를 올려 주세요.",
  };
  return messages[reason] || `원고 파일에서 텍스트를 읽지 못했습니다 (${reason}).`;
}
