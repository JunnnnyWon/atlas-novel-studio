export function isOverviewWritten(project: {
  overviewStatus?: string | null;
  logline?: string | null;
  premise?: string | null;
}): boolean {
  if (project.overviewStatus === "ready") return true;
  return Boolean(project.logline?.trim() || project.premise?.trim());
}

export function hasEnoughManuscriptForOverview(project: {
  manuscripts?: { content?: string | null }[] | null;
}): boolean {
  return Boolean(project.manuscripts?.some((chapter) => (chapter.content || "").trim().length >= 10));
}

export function shouldAutoSuggestOverview(project: {
  creationMode?: string | null;
  overviewStatus?: string | null;
  manuscripts?: { content?: string | null }[] | null;
}): boolean {
  return project.creationMode === "manuscript"
    && (project.overviewStatus === "empty" || !project.overviewStatus)
    && hasEnoughManuscriptForOverview(project);
}
