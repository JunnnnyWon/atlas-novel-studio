import type { CanonCandidate, CanonKind } from "./types";

export type BibleGroup = {
  title: string;
  facts: CanonCandidate[];
};

export function approvedCanonFacts(candidates: CanonCandidate[]): CanonCandidate[] {
  return candidates.filter((candidate) => candidate.status === "approved");
}

export function groupCanonByTitle(facts: CanonCandidate[]): BibleGroup[] {
  const map = new Map<string, CanonCandidate[]>();
  for (const fact of facts) {
    const key = fact.title.trim() || "이름 없음";
    const list = map.get(key);
    if (list) list.push(fact);
    else map.set(key, [fact]);
  }
  return [...map.entries()].map(([title, grouped]) => ({ title, facts: grouped }));
}

export function searchBibleGroups(
  groups: BibleGroup[],
  query: string,
  kind: "all" | CanonKind = "all"
): BibleGroup[] {
  const needle = query.trim().toLowerCase();
  return groups
    .map((group) => ({
      ...group,
      facts: group.facts.filter((fact) => {
        if (kind !== "all" && fact.kind !== kind) return false;
        if (!needle) return true;
        const haystack = `${group.title} ${fact.title} ${fact.statement} ${fact.tags.join(" ")}`.toLowerCase();
        return haystack.includes(needle);
      }),
    }))
    .filter((group) => group.facts.length > 0);
}
