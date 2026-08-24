/** Client-safe manuscript upload allowlist. Keep in sync with extractFile. */

export const MANUSCRIPT_FILE_ACCEPT = ".txt,.md,.markdown,.docx,.pdf,.hwpx";
export const MANUSCRIPT_FILE_PATTERN = /\.(txt|md|markdown|docx|pdf|hwpx)$/i;
export const MANUSCRIPT_FORMAT_LABEL = "TXT, MD, DOCX, PDF, HWPX";

export function isManuscriptFilename(filename: string): boolean {
  return MANUSCRIPT_FILE_PATTERN.test(filename);
}

export function isLegacyHwpFilename(filename: string): boolean {
  return /\.hwp$/i.test(filename) && !/\.hwpx$/i.test(filename);
}

export function manuscriptFormatError(filename?: string): string {
  if (filename && isLegacyHwpFilename(filename)) {
    return `${filename}: HWP는 PDF 또는 HWPX로 저장한 뒤 올려 주세요.`;
  }
  const prefix = filename ? `${filename}: ` : "";
  return `${prefix}${MANUSCRIPT_FORMAT_LABEL}만 지원합니다.`;
}

/** One file uses the sync manuscript path; two or more stay on the batch path. */
export function incomingManuscriptAssignment(
  multiple: boolean,
  fileCount: number,
): "file" | "files" | "reject-multiple" {
  if (fileCount < 1) return "reject-multiple";
  if (!multiple && fileCount !== 1) return "reject-multiple";
  if (multiple && fileCount > 1) return "files";
  return "file";
}

/**
 * Landing keeps a single file on `onFile`. Batch import (원본 담기) only
 * implements `onFiles`, so a lone file must still go there.
 */
export function resolveIncomingManuscriptHandler(
  multiple: boolean,
  fileCount: number,
  handlers: { file?: boolean; files?: boolean },
): "file" | "files" | "reject-multiple" {
  const mode = incomingManuscriptAssignment(multiple, fileCount);
  if (mode === "reject-multiple") return mode;
  if (mode === "files") return handlers.files ? "files" : "reject-multiple";
  if (handlers.file) return "file";
  if (handlers.files) return "files";
  return "file";
}
