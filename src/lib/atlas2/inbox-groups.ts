import type { CanonCandidate } from "./types";

export type InboxGroup = {
  key: string;
  title: string;
  items: CanonCandidate[];
};

function normalizeTitle(title: string) {
  return title.trim().replace(/\s+/g, " ").toLowerCase();
}

export function groupInboxCandidates(candidates: CanonCandidate[]): InboxGroup[] {
  const map = new Map<string, InboxGroup>();
  for (const candidate of candidates) {
    const key = normalizeTitle(candidate.title) || candidate.id;
    const existing = map.get(key);
    if (existing) existing.items.push(candidate);
    else map.set(key, { key, title: candidate.title.trim() || "이름 없음", items: [candidate] });
  }
  return [...map.values()].sort((left, right) => right.items.length - left.items.length || left.title.localeCompare(right.title, "ko"));
}
