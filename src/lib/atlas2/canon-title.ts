import { CANON_KIND_LABEL } from "./types";

const GENERIC_TITLES = new Set([
  "인물",
  "설정",
  "사건",
  "관계",
  "복선",
  "지식 상태",
  "인물 설정",
  "배경 설정",
  "세계",
  "장소",
  "세계·장소",
  "이름 없음",
]);

export function isGenericCanonTitle(title: string): boolean {
  const trimmed = title.trim();
  if (!trimmed) return true;
  if (GENERIC_TITLES.has(trimmed)) return true;
  return (Object.values(CANON_KIND_LABEL) as string[]).includes(trimmed);
}

/** Pull a proper-noun-ish entity name from a sentence. Returns null when none is obvious. */
export function extractEntityName(sentence: string): string | null {
  const quoted = sentence.match(/[「『“"']([^」』”"']{1,20})[」』”"']/);
  if (quoted && !isGenericCanonTitle(quoted[1])) return quoted[1].trim();
  const pair = sentence.match(/([\p{L}\p{N}]{2,12})(?:와|과)\s*([\p{L}\p{N}]{2,12})/u);
  if (pair) {
    const left = stripNameParticle(pair[1]);
    const right = stripNameParticle(pair[2]);
    if (left && right && !isGenericCanonTitle(left) && !isGenericCanonTitle(right)) {
      return `${left}와 ${right}`;
    }
  }
  // Topic particles (은/는) mark asserted subjects. Nominative 이/가 also
  // matches adverbs and body parts: 어디선가 → 어디선, 손끝이 → 손끝.
  const subject = sentence.match(/^\s*([\p{L}\p{N}]{2,12})(?:은|는)\s/u);
  if (subject) {
    const name = stripNameParticle(subject[1]);
    if (name && !isGenericCanonTitle(name)) return name;
  }
  return null;
}

function stripNameParticle(name: string): string {
  return name.replace(/(?:의|는|은|이|가|를|을|와|과|도)$/u, "");
}

export function sanitizeCanonTitle(title: string | undefined, statement: string): string {
  const trimmed = (title || "").trim();
  if (trimmed && !isGenericCanonTitle(trimmed)) return trimmed.slice(0, 40);
  const extracted = extractEntityName(statement);
  if (extracted) return extracted.slice(0, 40);
  const fallback = statement.trim().slice(0, 24);
  return fallback || "이름 없음";
}
