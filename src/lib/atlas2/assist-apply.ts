import { selectedTextHash } from "./checksum";
import type { AssistSnapshot } from "./types";

export const ASSIST_STALE_MESSAGE = "문장을 다시 선택해 주세요.";

export function replaceExactRange(content: string, start: number, end: number, replacement: string): string {
  return content.slice(0, start) + replacement + content.slice(end);
}

export function assistSnapshotLive(snapshot: AssistSnapshot, now = Date.now()): boolean {
  return snapshot.expiresAt > now;
}

export function validateAssistApply(input: {
  snapshot: AssistSnapshot;
  chapterId: string;
  chapterVersion: number;
  chapterContent: string;
  alternative: string;
  now?: number;
}): { ok: true; nextContent: string } | { ok: false; reason: "stale" | "mismatch" } {
  if (!assistSnapshotLive(input.snapshot, input.now)) return { ok: false, reason: "stale" };
  if (input.snapshot.chapterId !== input.chapterId) return { ok: false, reason: "mismatch" };
  if (input.snapshot.chapterVersion !== input.chapterVersion) return { ok: false, reason: "stale" };
  const current = input.chapterContent.slice(input.snapshot.selectionStart, input.snapshot.selectionEnd);
  if (selectedTextHash(current) !== input.snapshot.selectedTextHash) return { ok: false, reason: "mismatch" };
  if (current !== input.snapshot.selectedText) return { ok: false, reason: "mismatch" };
  return {
    ok: true,
    nextContent: replaceExactRange(
      input.chapterContent,
      input.snapshot.selectionStart,
      input.snapshot.selectionEnd,
      input.alternative,
    ),
  };
}

/** Hide alternatives that drop named entities or explode length (AI-01). */
export function preservationChecks(original: string, alternative: string): { ok: boolean; reason?: string } {
  if (!alternative.trim()) return { ok: false, reason: "empty" };
  if (alternative === original) return { ok: false, reason: "unchanged" };
  const ratio = alternative.length / Math.max(1, original.length);
  if (ratio > 3 || ratio < 0.25) return { ok: false, reason: "length" };
  const names = original.match(/[가-힣]{2,4}(?=은|는|이|가|을|를|의|도|만|과|와|께|에게)/g) || [];
  for (const name of new Set(names)) {
    if (!alternative.includes(name)) return { ok: false, reason: "entity" };
  }
  return { ok: true };
}

export function filterPreservedAlternatives(original: string, alternatives: string[]): string[] {
  return alternatives.filter((item) => preservationChecks(original, item).ok);
}

export function filterVoicePreservedAlternatives(original: string, alternatives: string[], voiceSamples: string[]): string[] {
  const preserved = filterPreservedAlternatives(original, alternatives);
  const markers = voiceSamples
    .join(" ")
    .match(/[가-힣]{2,6}(?:요|다|까|지|군|구나|하오|하네|말이야)/g) || [];
  const unique = Array.from(new Set(markers)).filter((marker) => original.includes(marker));
  if (!unique.length) return preserved;
  return preserved.filter((alternative) => unique.every((marker) => alternative.includes(marker)));
}
