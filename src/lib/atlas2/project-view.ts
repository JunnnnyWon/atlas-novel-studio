import type { CanonCandidate, ManuscriptChapter, Project } from "./types";

export function isChapterBodyLoaded(chapter: ManuscriptChapter): boolean {
  return typeof chapter.content === "string";
}

export function chapterCharCount(chapter: Pick<ManuscriptChapter, "content" | "characterCount">): number {
  if (typeof chapter.content === "string") return chapter.content.length;
  return chapter.characterCount ?? 0;
}

export function chapterStub(chapter: ManuscriptChapter): ManuscriptChapter {
  return {
    id: chapter.id,
    title: chapter.title,
    order: chapter.order,
    characterCount: chapterCharCount(chapter),
    summary: chapter.summary,
    version: chapter.version,
    createdAt: chapter.createdAt,
    updatedAt: chapter.updatedAt,
    lastAnalyzedRevisionId: chapter.lastAnalyzedRevisionId,
    activeAnalysisSourceId: chapter.activeAnalysisSourceId,
    analyzedVersion: chapter.analyzedVersion,
    deletedAt: chapter.deletedAt,
    workflowStatus: chapter.workflowStatus,
    targetCharacters: chapter.targetCharacters,
    deadlineAt: chapter.deadlineAt,
    publishedAt: chapter.publishedAt,
    povCharacter: chapter.povCharacter,
    chapterGoal: chapter.chapterGoal,
    authorNote: chapter.authorNote,
    hookNote: chapter.hookNote,
  };
}

export function stripManuscriptBodies(project: Project): Project {
  return {
    ...project,
    manuscripts: project.manuscripts.map(chapterStub),
    manuscriptRevisions: project.manuscriptRevisions.map((revision) => ({
      ...revision,
      content: "",
      contentRich: null,
    })),
  };
}

export function toProjectMetadata(project: Project): Project {
  return {
    ...stripManuscriptBodies(project),
    sources: [],
    candidates: [],
    reviews: [],
    answers: [],
  };
}

export function mergeProjectMetadata(current: Project | null, incoming: Project): Project {
  if (!current) return incoming;
  const loaded = new Map(current.manuscripts.filter(isChapterBodyLoaded).map((chapter) => [chapter.id, chapter]));
  return {
    ...incoming,
    manuscripts: incoming.manuscripts.map((stub) => {
      const previous = loaded.get(stub.id);
      if (!previous || isChapterBodyLoaded(stub)) return stub;
      return {
        ...stub,
        content: previous.content,
        contentRich: previous.contentRich,
        summary: stub.summary || previous.summary,
        characterCount: chapterCharCount(previous),
      };
    }),
    sources: incoming.sources.length ? incoming.sources : current.sources,
    candidates: incoming.candidates.length ? incoming.candidates : current.candidates,
    reviews: incoming.reviews.length ? incoming.reviews : current.reviews,
    answers: incoming.answers.length ? incoming.answers : current.answers,
    manuscriptRevisions: current.manuscriptRevisions,
    styleGuide: incoming.styleGuide ?? current.styleGuide,
    projectSummary: incoming.projectSummary ?? current.projectSummary,
    arcSummaries: incoming.arcSummaries ?? current.arcSummaries,
  };
}

export function mergeLoadedChapter(project: Project, chapter: ManuscriptChapter, unloadOthers = true): Project {
  return {
    ...project,
    manuscripts: project.manuscripts.map((item) => {
      if (item.id === chapter.id) {
        return { ...item, ...chapter, characterCount: chapterCharCount(chapter) };
      }
      if (unloadOthers && isChapterBodyLoaded(item)) return chapterStub(item);
      return item;
    }),
  };
}

export function upsertCandidate(project: Project, candidate: CanonCandidate): Project {
  const exists = project.candidates.some((item) => item.id === candidate.id);
  return {
    ...project,
    candidates: exists
      ? project.candidates.map((item) => item.id === candidate.id ? candidate : item)
      : [candidate, ...project.candidates],
  };
}

export function hasManuscriptBody(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  const project = value as { manuscripts?: Array<{ content?: unknown; contentRich?: unknown }> };
  return (project.manuscripts || []).some((chapter) => typeof chapter.content === "string" || chapter.contentRich != null);
}
