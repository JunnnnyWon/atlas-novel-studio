import type { CanonCandidate, Project } from "./types";

export function chapterOrderInRange(
  order: number | undefined,
  from?: number,
  to?: number,
): boolean {
  if (typeof order !== "number") return true;
  if (typeof from === "number" && order < from) return false;
  if (typeof to === "number" && order > to) return false;
  return true;
}

export function canonRevealedAt(candidate: CanonCandidate, throughChapterOrder?: number): boolean {
  if (typeof throughChapterOrder !== "number") return true;
  if (typeof candidate.revealedAtChapterOrder === "number") {
    return candidate.revealedAtChapterOrder <= throughChapterOrder;
  }
  return chapterOrderInRange(throughChapterOrder, candidate.validFromChapterOrder, undefined);
}

export function canonValidAt(candidate: CanonCandidate, throughChapterOrder?: number): boolean {
  if (typeof throughChapterOrder !== "number") {
    return true;
  }
  return chapterOrderInRange(throughChapterOrder, candidate.validFromChapterOrder, candidate.validToChapterOrder)
    && canonRevealedAt(candidate, throughChapterOrder);
}

export function canonSupersededAt(
  candidate: CanonCandidate,
  throughChapterOrder: number | undefined,
  all: CanonCandidate[],
): boolean {
  return all.some((other) => {
    if (other.id === candidate.id) return false;
    if (other.supersedesCanonId !== candidate.id) return false;
    if (other.status === "retired" || other.status === "rejected" || other.status === "superseded") return false;
    return canonValidAt(other, throughChapterOrder);
  });
}

/** Confirmed facts only. `needs_revalidation` is a warning, never a grounded fact. */
export function canonHoldsAt(
  candidate: CanonCandidate,
  throughChapterOrder: number | undefined,
  all: CanonCandidate[],
): boolean {
  if (candidate.status !== "approved") return false;
  if (!canonValidAt(candidate, throughChapterOrder)) return false;
  if (canonSupersededAt(candidate, throughChapterOrder, all)) return false;
  return true;
}

export function approvedCanonAt(project: Project, throughChapterOrder?: number): CanonCandidate[] {
  return project.candidates.filter((candidate) => canonHoldsAt(candidate, throughChapterOrder, project.candidates));
}

export function knowledgeSlice(
  project: Project,
  input: { throughChapterOrder: number; characterId?: string },
): CanonCandidate[] {
  return approvedCanonAt(project, input.throughChapterOrder).filter((candidate) => {
    if (candidate.kind !== "knowledge") return false;
    if (!input.characterId) return true;
    const knownBy = candidate.knownByCharacterIds || [];
    return knownBy.includes(input.characterId);
  });
}

export function relationshipSlice(project: Project, throughChapterOrder: number): CanonCandidate[] {
  return approvedCanonAt(project, throughChapterOrder).filter((candidate) => candidate.kind === "relationship");
}

export function parseOptionalOrder(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return Math.trunc(value);
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return Math.trunc(parsed);
  }
  return undefined;
}

export function throughOrderForReview(project: Project, chapterId?: string, draftLabel?: string): number | undefined {
  const chapters = project.manuscripts.filter((chapter) => !chapter.deletedAt).sort((left, right) => left.order - right.order);
  if (chapterId) {
    const match = chapters.find((chapter) => chapter.id === chapterId);
    if (match) return match.order;
  }
  if (draftLabel) {
    const match = chapters.find((chapter) => chapter.title === draftLabel || draftLabel.includes(chapter.title));
    if (match) return match.order;
  }
  return chapters.at(-1)?.order;
}
