import type { CanonKind, CandidateStatus, ContextAnswer, DraftReview, ManuscriptChapter, Project, Source, SourceState } from "./types";
import { paginateBy, type CursorPage } from "./cursor-page";
import { chapterStub } from "./project-view";
import { getProject } from "./store";
import { approvedCanonAt, parseOptionalOrder } from "./temporal-canon";
import { visibleChapters } from "./source-lifecycle";

export async function listChapterPage(projectId: string, cursor?: string | null): Promise<CursorPage<ManuscriptChapter> | null> {
  const project = await getProject(projectId);
  if (!project) return null;
  return paginateBy(visibleChapters(project).map(chapterStub), cursor, (chapter) => ({ sort: chapter.order, id: chapter.id }));
}

export async function listCanonPage(projectId: string, query: {
  cursor?: string | null;
  status?: string | null;
  kind?: string | null;
  through?: string | number | null;
}): Promise<CursorPage<Project["candidates"][number]> | null> {
  const project = await getProject(projectId);
  if (!project) return null;
  const through = parseOptionalOrder(query.through);
  const status = query.status && query.status !== "all" ? query.status as CandidateStatus : undefined;
  const kind = query.kind && query.kind !== "all" ? query.kind as CanonKind : undefined;
  const items = (typeof through === "number" ? approvedCanonAt(project, through) : project.candidates)
    .filter((candidate) => !status || candidate.status === status)
    .filter((candidate) => !kind || candidate.kind === kind);
  return paginateBy(items, query.cursor, (candidate) => ({ sort: -candidate.createdAt, id: candidate.id }));
}

export async function listSourcePage(projectId: string, query: {
  cursor?: string | null;
  state?: string | null;
}): Promise<CursorPage<Source> | null> {
  const project = await getProject(projectId);
  if (!project) return null;
  const state = query.state && query.state !== "all" ? query.state as SourceState : undefined;
  const items = project.sources.filter((source) => !state || (source.state || "active") === state);
  return paginateBy(items, query.cursor, (source) => ({ sort: source.createdAt, id: source.id }));
}

export async function listReviewPage(projectId: string, cursor?: string | null): Promise<CursorPage<DraftReview> | null> {
  const project = await getProject(projectId);
  if (!project) return null;
  return paginateBy(project.reviews, cursor, (review) => ({ sort: -review.createdAt, id: review.id }));
}

export async function listAnswerPage(projectId: string, query: {
  cursor?: string | null;
  threadId?: string | null;
}): Promise<CursorPage<ContextAnswer> | null> {
  const project = await getProject(projectId);
  if (!project) return null;
  const items = project.answers.filter((answer) => !query.threadId || answer.threadId === query.threadId);
  return paginateBy(items, query.cursor, (answer) => ({ sort: -answer.createdAt, id: answer.id }));
}
