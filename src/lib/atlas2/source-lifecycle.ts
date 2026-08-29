import { sourceLifecycleV2Enabled } from "./flags";
import {
  chapterLineageKey,
  uploadLineageKey,
  type CanonCandidate,
  type ContextAnswer,
  type ManuscriptChapter,
  type Project,
  type RevalidationReason,
  type Source,
  type SourceState,
} from "./types";
import { approvedCanonAt } from "./temporal-canon";

export type LifecycleReport = {
  projectId: string;
  sourcesActive: number;
  sourcesSuperseded: number;
  sourcesDeletedHistory: number;
  canonRevalidated: number;
  pendingSuperseded: number;
  answersMarkedStale: number;
};

export function visibleChapters(project: Project): ManuscriptChapter[] {
  return project.manuscripts.filter((chapter) => !chapter.deletedAt).sort((a, b) => a.order - b.order);
}

export function isActiveSource(source: Source): boolean {
  return (source.state || "active") === "active";
}

export function spanSourceId(project: Project, spanId: string): string | undefined {
  for (const source of project.sources) {
    if (source.spans.some((span) => span.id === spanId)) return source.id;
  }
  return undefined;
}

export function evidenceSourceIdsFor(candidate: CanonCandidate, project: Project): string[] {
  if (candidate.evidenceSourceIds?.length) {
    return Array.from(new Set(candidate.evidenceSourceIds));
  }
  const ids = candidate.evidence
    .map((spanId) => spanSourceId(project, spanId))
    .filter((id): id is string => Boolean(id));
  return Array.from(new Set(ids));
}

export function activeSourceIds(project: Project): Set<string> {
  return new Set(project.sources.filter(isActiveSource).map((source) => source.id));
}

export function retrievalSources(project: Project): Source[] {
  if (!sourceLifecycleV2Enabled()) return project.sources;
  return project.sources.filter(isActiveSource);
}

export function freshApprovedCanon(project: Project, throughChapterOrder?: number): CanonCandidate[] {
  let approved: CanonCandidate[];
  if (!sourceLifecycleV2Enabled()) {
    approved = project.candidates.filter((candidate) => candidate.status === "approved");
  } else {
    const active = activeSourceIds(project);
    approved = project.candidates.filter((candidate) => {
      if (candidate.status !== "approved") return false;
      const sourceIds = evidenceSourceIdsFor(candidate, project);
      if (sourceIds.length === 0) return candidate.origin === "local";
      return sourceIds.every((id) => active.has(id));
    });
  }
  return approvedCanonAt({ ...project, candidates: approved }, throughChapterOrder);
}

export function attachSourceLifecycle(source: Source, extra: Partial<Source> = {}): Source {
  const lineageKey = extra.lineageKey
    || source.lineageKey
    || (source.manuscriptChapterId ? chapterLineageKey(source.manuscriptChapterId) : uploadLineageKey(source.id));
  return {
    ...source,
    ...extra,
    lineageKey,
    state: extra.state || source.state || "active",
  };
}

export function attachCandidateSources(candidate: CanonCandidate, project: Project, fallbackSourceId?: string): CanonCandidate {
  const inferred = evidenceSourceIdsFor(candidate, project);
  const evidenceSourceIds = inferred.length ? inferred : fallbackSourceId ? [fallbackSourceId] : [];
  return { ...candidate, evidenceSourceIds };
}

function sortNewest(a: Source, b: Source): number {
  const version = (b.manuscriptVersion || 0) - (a.manuscriptVersion || 0);
  if (version !== 0) return version;
  return b.createdAt - a.createdAt;
}

export function applyCanonRevalidation(
  project: Project,
  sourceIds: Set<string>,
  reason: RevalidationReason,
): { revalidationCount: number; pendingSuperseded: number } {
  const now = Date.now();
  let revalidationCount = 0;
  let pendingSuperseded = 0;
  project.candidates = project.candidates.map((candidate) => {
    const evidenceIds = evidenceSourceIdsFor(candidate, project);
    const hits = evidenceIds.some((id) => sourceIds.has(id));
    if (!hits) return { ...candidate, evidenceSourceIds: evidenceIds };
    if (candidate.status === "approved") {
      revalidationCount += 1;
      return {
        ...candidate,
        evidenceSourceIds: evidenceIds,
        status: "needs_revalidation" as const,
        revalidationReason: reason,
        updatedAt: now,
      };
    }
    if (candidate.status === "pending") {
      pendingSuperseded += 1;
      return { ...candidate, evidenceSourceIds: evidenceIds, status: "superseded" as const, updatedAt: now };
    }
    return { ...candidate, evidenceSourceIds: evidenceIds };
  });
  return { revalidationCount, pendingSuperseded };
}

export function markAnswersStaleForSources(project: Project, sourceIds: Set<string>, reason: string): number {
  let count = 0;
  project.answers = project.answers.map((answer) => {
    const snapshotIds = new Set((answer.sourceSnapshot || []).map((item) => item.sourceId));
    const hits = snapshotIds.size
      ? [...sourceIds].some((id) => snapshotIds.has(id))
      : false;
    if (!hits) return answer;
    if (answer.stale) return answer;
    count += 1;
    return { ...answer, stale: true, staleReason: reason };
  });
  return count;
}

export function markLegacyAnswersStale(project: Project): number {
  let count = 0;
  project.answers = project.answers.map((answer) => {
    if (answer.sourceSnapshot && answer.sourceSnapshot.length > 0) return answer;
    if (answer.stale && answer.staleReason === "legacy-no-snapshot") return answer;
    count += 1;
    return { ...answer, stale: true, staleReason: "legacy-no-snapshot" };
  });
  return count;
}

export function answerSourceSnapshot(project: Project): NonNullable<ContextAnswer["sourceSnapshot"]> {
  return retrievalSources(project).map((source) => ({
    sourceId: source.id,
    state: source.state || "active",
    version: source.manuscriptVersion,
  }));
}

export type ChapterAnalysisInput = {
  chapterId: string;
  source: Source;
  candidates: CanonCandidate[];
  revisionId?: string;
};

export function applyChapterAnalysis(project: Project, input: ChapterAnalysisInput): {
  project: Project;
  revalidationCount: number;
  supersededSourceId?: string;
  activeSourceId: string;
} {
  const now = Date.now();
  const chapter = project.manuscripts.find((item) => item.id === input.chapterId);
  const lineageKey = chapterLineageKey(input.chapterId);
  const previousActive = project.sources.filter(
    (source) => source.lineageKey === lineageKey && isActiveSource(source) && source.id !== input.source.id,
  );
  const supersededSourceId = previousActive[0]?.id;
  const previousIds = new Set(previousActive.map((source) => source.id));

  const nextSource = attachSourceLifecycle(input.source, {
    lineageKey,
    state: "active",
    manuscriptChapterId: input.chapterId,
    manuscriptRevisionId: input.revisionId || input.source.manuscriptRevisionId,
    manuscriptVersion: chapter?.version,
  });

  project.sources = project.sources.map((source) => {
    if (!previousIds.has(source.id)) return source;
    return {
      ...source,
      state: "superseded" as const,
      deactivatedAt: now,
      supersededBySourceId: nextSource.id,
    };
  });
  if (!project.sources.some((source) => source.id === nextSource.id)) {
    project.sources.push(nextSource);
  } else {
    project.sources = project.sources.map((source) => source.id === nextSource.id ? nextSource : source);
  }

  const { revalidationCount } = applyCanonRevalidation(project, previousIds, "source-superseded");
  markAnswersStaleForSources(project, previousIds, "source-superseded");

  const candidateIds = new Set(project.candidates.map((candidate) => candidate.id));
  for (const candidate of input.candidates) {
    if (candidateIds.has(candidate.id)) continue;
    project.candidates.push(attachCandidateSources(candidate, project, nextSource.id));
    candidateIds.add(candidate.id);
  }

  if (chapter) {
    chapter.activeAnalysisSourceId = nextSource.id;
    chapter.analyzedVersion = chapter.version;
    if (input.revisionId) chapter.lastAnalyzedRevisionId = input.revisionId;
  }

  return { project, revalidationCount, supersededSourceId, activeSourceId: nextSource.id };
}

export function softDeleteChapter(project: Project, chapterId: string): {
  ok: boolean;
  sourceIds: Set<string>;
  revalidationCount: number;
} {
  const chapter = project.manuscripts.find((item) => item.id === chapterId);
  if (!chapter || chapter.deletedAt) return { ok: false, sourceIds: new Set(), revalidationCount: 0 };
  const now = Date.now();
  chapter.deletedAt = now;
  const sourceIds = new Set(
    project.sources
      .filter((source) => source.manuscriptChapterId === chapterId && isActiveSource(source))
      .map((source) => source.id),
  );
  project.sources = project.sources.map((source) => {
    if (!sourceIds.has(source.id)) return source;
    return { ...source, state: "deleted_history" as const, deactivatedAt: now };
  });
  const { revalidationCount } = applyCanonRevalidation(project, sourceIds, "chapter-deleted");
  markAnswersStaleForSources(project, sourceIds, "chapter-deleted");
  return { ok: true, sourceIds, revalidationCount };
}

export function chapterDeleteImpact(project: Project, chapterId: string) {
  const sourceIds = new Set(
    project.sources
      .filter((source) => source.manuscriptChapterId === chapterId)
      .map((source) => source.id),
  );
  const sourceCount = project.sources.filter((source) => source.manuscriptChapterId === chapterId && isActiveSource(source)).length;
  const canonCount = project.candidates.filter((candidate) => {
    const evidenceIds = [...(candidate.evidenceSourceIds || []), ...candidate.evidence];
    return evidenceIds.some((id) => sourceIds.has(id));
  }).length;
  return { sourceCount, canonCount };
}

export function restoreChapter(project: Project, chapterId: string): boolean {
  const chapter = project.manuscripts.find((item) => item.id === chapterId);
  if (!chapter?.deletedAt) return false;
  chapter.deletedAt = undefined;
  const lineage = chapterLineageKey(chapterId);
  const related = project.sources
    .filter((source) => source.manuscriptChapterId === chapterId || source.lineageKey === lineage)
    .slice()
    .sort(sortNewest);
  const latest = related[0];
  const now = Date.now();
  project.sources = project.sources.map((source) => {
    if (source.manuscriptChapterId !== chapterId && source.lineageKey !== lineage) return source;
    if (latest && source.id === latest.id) {
      return { ...source, state: "active" as const, deactivatedAt: undefined, supersededBySourceId: undefined };
    }
    return {
      ...source,
      state: "superseded" as const,
      deactivatedAt: source.deactivatedAt || now,
      supersededBySourceId: latest?.id,
    };
  });
  if (latest) {
    chapter.activeAnalysisSourceId = latest.id;
    chapter.analyzedVersion = latest.manuscriptVersion;
  }
  return true;
}

export function backfillProjectLifecycle(project: Project): { project: Project; report: LifecycleReport } {
  const liveChapterIds = new Set(visibleChapters(project).map((chapter) => chapter.id));
  const allChapterIds = new Set(project.manuscripts.map((chapter) => chapter.id));
  const byLineage = new Map<string, Source[]>();

  project.sources = project.sources.map((source) => {
    const manuscript = source.kind === "manuscript" || Boolean(source.manuscriptChapterId);
    const lineageKey = source.lineageKey
      || (source.manuscriptChapterId ? chapterLineageKey(source.manuscriptChapterId) : uploadLineageKey(source.id));
    let state: SourceState = source.state || "active";
    if (manuscript && source.manuscriptChapterId && !allChapterIds.has(source.manuscriptChapterId)) {
      state = "deleted_history";
    } else if (manuscript && source.manuscriptChapterId && !liveChapterIds.has(source.manuscriptChapterId)) {
      state = "deleted_history";
    } else if (manuscript && !source.manuscriptChapterId) {
      state = "deleted_history";
    }
    const next = { ...source, lineageKey, state };
    if (state !== "deleted_history") {
      const group = byLineage.get(lineageKey) || [];
      group.push(next);
      byLineage.set(lineageKey, group);
    }
    return next;
  });

  const chosen = new Map<string, string>();
  for (const [lineageKey, group] of byLineage) {
    const sorted = group.slice().sort(sortNewest);
    const active = sorted[0];
    if (!active) continue;
    chosen.set(lineageKey, active.id);
  }

  project.sources = project.sources.map((source) => {
    if (source.state === "deleted_history" || source.state === "archived") return source;
    const winner = chosen.get(source.lineageKey || source.id);
    if (!winner) return { ...source, state: "active" as const };
    if (source.id === winner) {
      return { ...source, state: "active" as const, deactivatedAt: undefined, supersededBySourceId: undefined };
    }
    return {
      ...source,
      state: "superseded" as const,
      deactivatedAt: source.deactivatedAt || source.createdAt,
      supersededBySourceId: winner,
    };
  });

  const active = activeSourceIds(project);
  let canonRevalidated = 0;
  let pendingSuperseded = 0;
  project.candidates = project.candidates.map((candidate) => {
    const evidenceSourceIds = evidenceSourceIdsFor(candidate, project);
    const next = { ...candidate, evidenceSourceIds };
    const allActive = evidenceSourceIds.length > 0 && evidenceSourceIds.every((id) => active.has(id));
    const anyNonActive = evidenceSourceIds.some((id) => !active.has(id));
    if (next.status === "approved" && (!allActive || anyNonActive)) {
      canonRevalidated += 1;
      return {
        ...next,
        status: "needs_revalidation" as const,
        revalidationReason: next.revalidationReason || "source-superseded",
      };
    }
    if (next.status === "pending" && evidenceSourceIds.length > 0 && !allActive) {
      pendingSuperseded += 1;
      return { ...next, status: "superseded" as const };
    }
    return next;
  });

  const answersMarkedStale = markLegacyAnswersStale(project);

  for (const chapter of project.manuscripts) {
    if (chapter.deletedAt) continue;
    const activeForChapter = project.sources.find(
      (source) => source.manuscriptChapterId === chapter.id && isActiveSource(source),
    );
    if (activeForChapter) {
      chapter.activeAnalysisSourceId = activeForChapter.id;
      chapter.analyzedVersion = activeForChapter.manuscriptVersion ?? chapter.analyzedVersion;
    }
  }

  return {
    project,
    report: {
      projectId: project.id,
      sourcesActive: project.sources.filter((source) => source.state === "active").length,
      sourcesSuperseded: project.sources.filter((source) => source.state === "superseded").length,
      sourcesDeletedHistory: project.sources.filter((source) => source.state === "deleted_history").length,
      canonRevalidated,
      pendingSuperseded,
      answersMarkedStale,
    },
  };
}
