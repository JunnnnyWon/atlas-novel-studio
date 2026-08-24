import { NextResponse } from "next/server";
import { guardAtlas2MutationOrigin, requireAtlas2Project } from "@/lib/atlas2/access";
import { runExtract } from "@/lib/atlas2/ai";
import { appendManuscriptRevision, findChapter } from "@/lib/atlas2/manuscript";
import { Atlas2WriteConflictError, getProject, newId, saveProject } from "@/lib/atlas2/store";
import type { ManuscriptRevision, Project } from "@/lib/atlas2/types";
import { buildSource, sourceOrdinalFromId } from "@/lib/atlas2/text";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function mergeAnalysis(project: Project, input: {
  chapterId: string;
  analyzedVersion: number;
  revision: ManuscriptRevision;
  source: Project["sources"][number];
  candidates: Project["candidates"];
  previousSpanIds: Set<string>;
}) {
  const otherRevisions = project.manuscriptRevisions.filter((item) => item.chapterId !== input.chapterId);
  const chapterRevisions = project.manuscriptRevisions
    .filter((item) => item.chapterId === input.chapterId && item.id !== input.revision.id)
    .concat(input.revision)
    .slice(-20);
  project.manuscriptRevisions = otherRevisions.concat(chapterRevisions);
  project.sources = project.sources
    .filter((item) => item.id !== input.source.id)
    .concat(input.source);
  project.candidates = project.candidates.map((candidate) =>
    candidate.status === "pending" && candidate.evidence.some((id) => input.previousSpanIds.has(id))
      ? { ...candidate, status: "superseded" as const, updatedAt: Date.now() }
      : candidate
  );
  const candidateIds = new Set(project.candidates.map((candidate) => candidate.id));
  project.candidates.push(...input.candidates.filter((candidate) => !candidateIds.has(candidate.id)));
  const latestChapter = findChapter(project, input.chapterId);
  if (latestChapter?.version === input.analyzedVersion) latestChapter.lastAnalyzedRevisionId = input.revision.id;
  return project;
}

async function saveAnalysisWithRetry(projectId: string, actorId: string, input: Parameters<typeof mergeAnalysis>[1]) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const latest = await getProject(projectId);
    if (!latest) return null;
    try {
      return await saveProject(mergeAnalysis(latest, input), actorId);
    } catch (error) {
      if (!(error instanceof Atlas2WriteConflictError) || attempt === 2) throw error;
    }
  }
  return null;
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string; chapterId: string }> }
) {
  const { id, chapterId } = await params;
  const originResponse = guardAtlas2MutationOrigin(request);
  if (originResponse) return originResponse;
  const auth = await requireAtlas2Project(request, id, "write");
  if (!auth.ok) return auth.response;
  const project = await getProject(id);
  if (!project) return NextResponse.json({ error: "작품을 찾을 수 없습니다." }, { status: 404 });
  const chapter = findChapter(project, chapterId);
  if (!chapter) return NextResponse.json({ error: "회차를 찾을 수 없습니다." }, { status: 404 });
  if (chapter.content.trim().length < 10) return NextResponse.json({ error: "분석할 원고가 너무 짧습니다." }, { status: 400 });

  const revision = appendManuscriptRevision(project, chapter, "analysis");
  const previousSourceIds = new Set(
    project.sources.filter((source) => source.manuscriptChapterId === chapter.id).map((source) => source.id)
  );
  const sourceId = newId("src");
  const source = buildSource({
    id: sourceId,
    ordinal: sourceOrdinalFromId(sourceId),
    label: `${chapter.title} · 분석본 v${chapter.version}`,
    kind: "manuscript",
    text: chapter.content,
    createdAt: Date.now(),
  });
  source.manuscriptChapterId = chapter.id;
  source.manuscriptRevisionId = revision.id;
  const previousSpanIds = new Set(
    project.sources
      .filter((item) => previousSourceIds.has(item.id))
      .flatMap((item) => item.spans.map((span) => span.id))
  );
  const analysisSnapshot = { ...project, sources: project.sources.concat(source) };
  const extraction = await runExtract(analysisSnapshot, source);
  const saved = await saveAnalysisWithRetry(id, auth.actor.userId, {
    chapterId,
    analyzedVersion: chapter.version,
    revision,
    source,
    candidates: extraction.candidates,
    previousSpanIds,
  });
  if (!saved) return NextResponse.json({ error: "작품을 찾을 수 없습니다." }, { status: 404 });
  return NextResponse.json({
    project: saved,
    revision,
    source,
    candidates: extraction.candidates,
    provider: extraction.provider,
    fallback: extraction.fallback,
    fallbackReason: extraction.fallbackReason,
  });
}
