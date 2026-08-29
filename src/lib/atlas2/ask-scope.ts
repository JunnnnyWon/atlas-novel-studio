import { withAskRetrievalSources } from "./ask-grounding";
import { visibleChapters } from "./source-lifecycle";
import { approvedCanonAt, canonSupersededAt, canonValidAt, knowledgeSlice, relationshipSlice } from "./temporal-canon";
import type { ContextAnswer, Project } from "./types";

export type AskScopeInput = NonNullable<ContextAnswer["scope"]>;

export function defaultAskScope(currentChapterOrder?: number): AskScopeInput {
  return {
    throughChapterOrder: currentChapterOrder,
    includePlannedCanon: false,
    audience: "writer",
  };
}

export function characterIdForQuestion(project: Project, question?: string): string | undefined {
  if (!question?.trim()) return undefined;
  const names = [
    ...project.characters.map((character) => character.name),
    ...project.candidates.filter((candidate) => candidate.kind === "character").map((candidate) => candidate.title),
  ]
    .filter((name): name is string => Boolean(name && name.trim()))
    .sort((left, right) => right.length - left.length);
  return names.find((name) => question.includes(name));
}

export function preferredCanonForAsk(project: Project, throughChapterOrder?: number, question?: string) {
  if (typeof throughChapterOrder !== "number") return [];
  const characterId = characterIdForQuestion(project, question);
  const knowledge = knowledgeSlice(project, { throughChapterOrder, characterId });
  const relationships = relationshipSlice(project, throughChapterOrder);
  const seen = new Set<string>();
  const preferred = [];
  for (const candidate of [...knowledge, ...relationships]) {
    if (seen.has(candidate.id)) continue;
    seen.add(candidate.id);
    preferred.push(candidate);
  }
  return preferred;
}

export function scopedProjectForAsk(project: Project, scope?: AskScopeInput | null, question?: string): Project {
  const live = visibleChapters(project);
  let allowed = live;
  if (typeof scope?.throughChapterOrder === "number") {
    allowed = live.filter((chapter) => chapter.order <= scope.throughChapterOrder!);
  }
  if (scope?.audience === "reader") {
    allowed = allowed.filter((chapter) => (chapter.workflowStatus || "draft") === "published");
  }
  const allowedIds = new Set(allowed.map((chapter) => chapter.id));
  const manuscripts = project.manuscripts.filter((chapter) => allowedIds.has(chapter.id));
  const withSources = withAskRetrievalSources({ ...project, manuscripts });
  const sources = withSources.sources.filter((source) => {
    if (!source.manuscriptChapterId) return true;
    return allowedIds.has(source.manuscriptChapterId);
  });
  const through = scope?.throughChapterOrder;
  let candidates = scope?.includePlannedCanon
    ? project.candidates.filter((candidate) => (
      candidate.status !== "retired"
      && canonValidAt(candidate, through)
      && !canonSupersededAt(candidate, through, project.candidates)
    ))
    : approvedCanonAt(project, through);
  const preferred = preferredCanonForAsk(project, through, question);
  if (preferred.length) {
    const preferredIds = new Set(preferred.map((candidate) => candidate.id));
    const rest = candidates.filter((candidate) => candidate.kind !== "knowledge" && candidate.kind !== "relationship" && !preferredIds.has(candidate.id));
    candidates = [...preferred, ...rest];
  }
  return { ...project, manuscripts, sources, candidates };
}

export function citationsStayInScope(project: Project, scope: AskScopeInput | null | undefined, citations: Array<{ text: string; chapterId?: string }>) {
  const scoped = scopedProjectForAsk(project, scope);
  const later = visibleChapters(project).filter((chapter) => {
    if (typeof scope?.throughChapterOrder !== "number") return false;
    return chapter.order > scope.throughChapterOrder;
  });
  return citations.every((citation) => {
    if (citation.chapterId && later.some((chapter) => chapter.id === citation.chapterId)) return false;
    return !later.some((chapter) => (chapter.content || "").includes(citation.text) && citation.text.length >= 8 && !scoped.manuscripts.some((allowed) => (allowed.content || "").includes(citation.text)));
  });
}
