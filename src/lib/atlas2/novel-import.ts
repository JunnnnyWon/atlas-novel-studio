import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inflateRawSync } from "node:zlib";
import type { SourceKind } from "./types";

export type NovelExtractResult =
  | { ok: true; kind: SourceKind; text: string }
  | { ok: false; reason: string };

export type WebNovelChapter = { title: string; content: string };

export type SplitWebNovel = {
  workTitle: string;
  preamble: string;
  chapters: WebNovelChapter[];
  foundHeadings: boolean;
};

const CHAPTER_HEADING = /^#?\s*\d+\s*화\s*$/;
const CHAPTER_SPLIT = /(?:^|\n)[ \t]*#?[ \t]*(\d+)[ \t]*화[ \t]*(?:\n|$)/g;
const SENTENCE_END = /(?:[.!?…]|[다요까죠네]\s*[.!?]|[”’"'」])\s*$/;
const NEW_BLOCK = /^(?:#?\s*\d+\s*화\s*$|\[SYSTEM\]|[“"『「]|[-–—]\s|▶|\d+\.\s)/;
const AUTHOR_CODE = /^\d{6,}\s*\/\s*\S/;

type ZipEntry = { name: string; body: Buffer };

function readZip(buffer: Buffer): ZipEntry[] {
  const entries: ZipEntry[] = [];
  let offset = 0;
  while (offset + 4 <= buffer.length) {
    const sig = buffer.readUInt32LE(offset);
    if (sig !== 0x04034b50) break;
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
    if (compSize === 0) break;
  }
  return entries;
}

function unescapeXml(value: string): string {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/\u00a0/g, " ");
}

function openAngle(value: string): boolean {
  return (value.match(/</g) || []).length > (value.match(/>/g) || []).length;
}

function isCompleteLine(line: string): boolean {
  const value = line.trim();
  if (!value) return true;
  if (CHAPTER_HEADING.test(value)) return true;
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
    if (CHAPTER_HEADING.test(buffer) || CHAPTER_HEADING.test(line)) {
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

export function hwpxXmlToText(xml: string): string {
  const paragraphs: string[] = [];
  for (const block of xml.split(/<\/hp:p>/i)) {
    const runs = Array.from(block.matchAll(/<hp:t\b[^>]*>([\s\S]*?)<\/hp:t>/gi));
    const line = unescapeXml(runs.map((match) => match[1].replace(/<[^>]+>/g, "")).join("")).replace(/\s+/g, " ").trim();
    if (line) paragraphs.push(line);
  }
  return paragraphs.join("\n\n");
}

export function extractHwpxText(buffer: Buffer): NovelExtractResult {
  const sections = readZip(buffer)
    .filter((entry) => /Contents\/section\d+\.xml$/i.test(entry.name))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  if (!sections.length) return { ok: false, reason: "hwpx-no-section" };
  const text = sections.map((entry) => hwpxXmlToText(entry.body.toString("utf8"))).filter(Boolean).join("\n\n").trim();
  if (!text) return { ok: false, reason: "hwpx-empty" };
  return { ok: true, kind: "hwpx", text };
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

function cleanWorkTitle(value: string): string {
  return value
    .replace(/[<>]/g, "")
    .replace(/[.。]\s*$/, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
}

function workTitleFromPreamble(preamble: string): string {
  const angle = preamble.match(/<([^>]+)>/);
  if (angle) return cleanWorkTitle(angle[1]);
  const line = preamble
    .split(/\n+/)
    .map((value) => value.trim())
    .find((value) => value && !AUTHOR_CODE.test(value) && value.length >= 2 && value.length <= 80);
  return line ? cleanWorkTitle(line) : "";
}

export function splitWebNovelChapters(text: string): SplitWebNovel {
  const normalized = text.replace(/\r\n/g, "\n").trim();
  if (!normalized) return { workTitle: "", preamble: "", chapters: [], foundHeadings: false };

  CHAPTER_SPLIT.lastIndex = 0;
  const matches = Array.from(normalized.matchAll(CHAPTER_SPLIT));
  if (matches.length === 0) {
    return { workTitle: "", preamble: "", chapters: [{ title: "1화", content: normalized }], foundHeadings: false };
  }

  const preamble = normalized.slice(0, matches[0].index ?? 0).trim();
  const chapters: WebNovelChapter[] = [];
  for (let index = 0; index < matches.length; index += 1) {
    const match = matches[index];
    const headingEnd = (match.index ?? 0) + match[0].length;
    const nextStart = index + 1 < matches.length ? matches[index + 1].index ?? normalized.length : normalized.length;
    const content = normalized.slice(headingEnd, nextStart).trim();
    if (!content) continue;
    chapters.push({ title: `${match[1]}화`, content });
  }

  return {
    workTitle: workTitleFromPreamble(preamble),
    preamble,
    chapters: chapters.length ? chapters : [{ title: "1화", content: normalized }],
    foundHeadings: true,
  };
}

export function chaptersFromManuscript(text: string, fallbackTitle = "1화"): WebNovelChapter[] {
  const split = splitWebNovelChapters(text);
  if (split.chapters.length >= 2) return split.chapters;
  const only = split.chapters[0];
  if (!only) return [{ title: fallbackTitle, content: text.trim() }];
  return [{ title: fallbackTitle || only.title, content: only.content || text.trim() }];
}

export function manuscriptPreviewWarnings(kind: SourceKind | undefined, split: SplitWebNovel): string[] {
  const warnings: string[] = [];
  if (split.chapters.length >= 2) {
    warnings.push(`이 파일에서 ${split.chapters.length}개 회차(${split.chapters.map((chapter) => chapter.title).join(", ")})를 찾았습니다. 가져오면 회차로 나눕니다.`);
  }
  if (kind === "pdf") {
    warnings.push("PDF는 줄바꿈이 조금 어색할 수 있습니다. 가능하면 HWPX를 올려 주세요.");
  }
  return warnings;
}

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
    "unsupported-hwp": "HWP는 PDF 또는 HWPX로 저장한 뒤 올려 주세요.",
    "unsupported-binary": "이 파일 형식은 지원하지 않습니다. TXT, MD, DOCX, PDF, HWPX를 올려 주세요.",
  };
  return messages[reason] || `원고 파일에서 텍스트를 읽지 못했습니다 (${reason}).`;
}
