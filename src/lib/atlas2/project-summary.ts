import { pendingCanonCount, revalidationCanonCount } from "./studio-copy";
import { visibleChapters } from "./source-lifecycle";
import type { Project, ProjectSummary } from "./types";
import type { AtlasProjectRole } from "@/lib/atlas-auth";

export function buildProjectSummary(project: Project, role?: AtlasProjectRole): ProjectSummary {
  const live = visibleChapters(project);
  const recent = live.slice().sort((left, right) => right.updatedAt - left.updatedAt)[0] || live[live.length - 1];
  return {
    id: project.id,
    title: project.title,
    genre: project.genre,
    topic: project.topic,
    updatedAt: project.updatedAt,
    sourceCount: project.sources.filter((source) => (source.state || "active") === "active").length,
    canonCount: project.candidates.filter((candidate) => candidate.status === "approved").length,
    manuscriptCount: live.length,
    role,
    recentChapterTitle: recent?.title,
    recentChapterId: recent?.id,
    characterCount: live.reduce((sum, chapter) => sum + (typeof chapter.content === "string" ? chapter.content.length : chapter.characterCount || 0), 0),
    pendingCanonCount: pendingCanonCount(project.candidates),
    revalidationCount: revalidationCanonCount(project.candidates),
    archivedAt: project.archivedAt,
  };
}
