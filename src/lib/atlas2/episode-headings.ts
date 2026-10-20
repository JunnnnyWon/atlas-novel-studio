// Episode heading detection. Pure (no Node APIs) so the editor can use it too.
// Atlas never splits a file on these headings; they only drive titles,
// "this file looks like several episodes" notices, and the editor split helper.

import type { SourceKind } from "./types";

const AUTHOR_CODE = /^\d{6,}\s*\/\s*\S/;

export type EpisodeHeading = { label: string; line: number };

const OPEN_BRACKET = "[\\[【<(〈《「]?";
const CLOSE_BRACKET = "[\\]】>)〉》」]?";
const AFTER_LABEL = "(?=$|[\\s.:\\-–—·])\\s*[.:\\-–—·]?\\s*(.*)$";
const NUMBERED_HEADING = new RegExp(`^${OPEN_BRACKET}\\s*(?:제\\s*)?(\\d{1,4})\\s*(화|회)\\s*${CLOSE_BRACKET}${AFTER_LABEL}`, "u");
const LATIN_HEADING = new RegExp(`^${OPEN_BRACKET}\\s*(?:ep|episode|chapter|ch)\\s*\\.?\\s*(\\d{1,4})\\s*${CLOSE_BRACKET}${AFTER_LABEL}`, "iu");
const SPECIAL_HEADING = new RegExp(`^${OPEN_BRACKET}\\s*(프롤로그|에필로그|외전|번외편?|prologue|epilogue)\\s*(\\d{1,3})?\\s*${CLOSE_BRACKET}${AFTER_LABEL}`, "iu");
const MAX_HEADING_LINE = 50;
const MAX_SUBTITLE = 30;

function acceptableSubtitle(value: string): boolean {
  if (!value) return true;
  if (value.length > MAX_SUBTITLE) return false;
  // Prose such as "3화 만에 끝났다." or dialogue is not a heading.
  return !/[.!?。…"“”'‘’]$/.test(value) && !/^["“'‘]/.test(value);
}

/** Recognise an episode heading line such as `1화`, `제3화 만남`, `[12화]`, `EP.4`, `프롤로그`. */
export function parseEpisodeHeading(rawLine: string): string | null {
  const line = rawLine.replace(/^#{1,6}\s*/, "").replace(/\s+/g, " ").trim();
  if (!line || line.length > MAX_HEADING_LINE) return null;

  const numbered = line.match(NUMBERED_HEADING);
  if (numbered) {
    const subtitle = numbered[3].trim();
    if (!acceptableSubtitle(subtitle)) return null;
    return [`${Number(numbered[1])}${numbered[2]}`, subtitle].filter(Boolean).join(" ");
  }
  const latin = line.match(LATIN_HEADING);
  if (latin) {
    const subtitle = latin[2].trim();
    if (!acceptableSubtitle(subtitle)) return null;
    return [`EP.${Number(latin[1])}`, subtitle].filter(Boolean).join(" ");
  }
  const special = line.match(SPECIAL_HEADING);
  if (special) {
    const subtitle = special[3].trim();
    if (!acceptableSubtitle(subtitle)) return null;
    return [`${special[1]}${special[2] ? ` ${Number(special[2])}` : ""}`, subtitle].filter(Boolean).join(" ");
  }
  return null;
}

export function findEpisodeHeadings(text: string): EpisodeHeading[] {
  const headings: EpisodeHeading[] = [];
  text.replace(/\r\n/g, "\n").split("\n").forEach((line, index) => {
    const label = parseEpisodeHeading(line);
    if (label) headings.push({ label, line: index });
  });
  return headings;
}

/** Body text shorter than this before a heading means the heading opens the file (title page). */
export const LEADING_PREAMBLE_CHARS = 200;

/**
 * Top-level block indexes worth offering as "split here" targets: every
 * episode heading except one that only has a short preamble (work title,
 * author line) above it, since splitting there would leave a near-empty chapter.
 */
export function splitTargetIndexes(blocks: string[]): Array<{ index: number; label: string }> {
  const targets: Array<{ index: number; label: string }> = [];
  let before = 0;
  blocks.forEach((block, index) => {
    const label = parseEpisodeHeading(block);
    if (label && index >= 1 && before >= LEADING_PREAMBLE_CHARS) targets.push({ index, label });
    before += block.replace(/\s+/g, "").length;
  });
  return targets;
}

/** An episode heading among the first few non-empty lines, plus the lines above it. */
export function leadingEpisodeHeading(text: string): { label: string; preamble: string } | null {
  const lines = text.replace(/\r\n/g, "\n").split("\n").map((line) => line.trim()).filter(Boolean).slice(0, 5);
  const index = lines.findIndex((line) => parseEpisodeHeading(line));
  if (index < 0) return null;
  return { label: parseEpisodeHeading(lines[index]) as string, preamble: lines.slice(0, index).join("\n") };
}

function cleanWorkTitle(value: string): string {
  return value
    .replace(/[<>]/g, "")
    .replace(/[.。]\s*$/, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
}

export function workTitleFromPreamble(preamble: string): string {
  const angle = preamble.match(/<([^>]+)>/);
  if (angle) return cleanWorkTitle(angle[1]);
  const line = preamble
    .split(/\n+/)
    .map((value) => value.trim())
    .find((value) => value && !AUTHOR_CODE.test(value) && value.length >= 2 && value.length <= 80);
  return line ? cleanWorkTitle(line) : "";
}

/** Chapters longer than this are probably several episodes pasted together. */
export const LONG_SINGLE_CHAPTER_CHARS = 30_000;

function headingPreview(labels: string[]): string {
  const shown = labels.slice(0, 4).join(", ");
  return labels.length > 4 ? `${shown} 등` : shown;
}

/**
 * Atlas stores one file as one chapter. When a file looks like several
 * episodes, tell the writer instead of guessing where to cut.
 */
export function multiEpisodeNotice(text: string): string | null {
  const labels = Array.from(new Set(findEpisodeHeadings(text).map((heading) => heading.label)));
  if (labels.length >= 2) {
    return `이 원고에 회차 제목처럼 보이는 줄이 ${labels.length}개 있습니다(${headingPreview(labels)}). `
      + "Atlas는 파일 하나를 회차 하나로 저장합니다. 한 화씩 파일로 나눠 올리거나, 가져온 뒤 편집기의 '여기서 회차 나누기'로 나눠 주세요.";
  }
  if (text.length > LONG_SINGLE_CHAPTER_CHARS) {
    return `이 원고는 ${text.length.toLocaleString("ko-KR")}자로 한 화 분량보다 깁니다. `
      + "여러 화가 들어 있다면 한 화씩 파일로 나눠 올리거나, 가져온 뒤 편집기의 '여기서 회차 나누기'로 나눠 주세요.";
  }
  return null;
}

export function manuscriptPreviewWarnings(kind: SourceKind | undefined, text: string): string[] {
  const warnings: string[] = [];
  const notice = multiEpisodeNotice(text);
  if (notice) warnings.push(notice);
  if (kind === "pdf") {
    warnings.push("PDF는 줄바꿈이 조금 어색할 수 있습니다. 가능하면 HWPX를 올려 주세요.");
  }
  return warnings;
}

