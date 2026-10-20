import { NextResponse } from "next/server";
import { guardAtlas2MutationOrigin, requireAtlas2Project } from "@/lib/atlas2/access";
import { runExtract } from "@/lib/atlas2/ai";
import { appendManuscriptRevision, findChapter } from "@/lib/atlas2/manuscript";
import { applyChapterAnalysis } from "@/lib/atlas2/source-lifecycle";
import { Atlas2WriteConflictError, getProject, newId, saveProject } from "@/lib/atlas2/store";
import { stripManuscriptBodies } from "@/lib/atlas2/project-view";
import type { ManuscriptRevision, Project, Source } from "@/lib/atlas2/types";
import { buildSource, sourceOrdinalFromId } from "@/lib/atlas2/text";
import { field, lengthOf, trackRoute } from "@/lib/atlas-route-tracking";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function mergeAnalysis(project: Project, input: {
  chapterId: string;
  analyzedVersion: number;
  revision: ManuscriptRevision;
  source: Source;
  candidates: Project["candidates"];
}) {
  const otherRevisions = project.manuscriptRevisions.filter((item) => item.chapterId !== input.chapterId);
  const chapterRevisions = project.manuscriptRevisions
    .filter((item) => item.chapterId === input.chapterId && item.id !== input.revision.id)
    .concat(input.revision)
    .slice(-20);
  project.manuscriptRevisions = otherRevisions.concat(chapterRevisions);
  applyChapterAnalysis(project, {
    chapterId: input.chapterId,
    source: input.source,
    candidates: input.candidates,
    revisionId: input.revision.id,
  });
  const latestChapter = findChapter(project, input.chapterId);
  if (latestChapter && latestChapter.version !== input.analyzedVersion) {
    latestChapter.lastAnalyzedRevisionId = undefined;
  }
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

async function handlePOST(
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
  if ((chapter.content || "").trim().length < 10) return NextResponse.json({ error: "분석할 원고가 너무 짧습니다." }, { status: 400 });

  const revision = appendManuscriptRevision(project, chapter, "analysis");
  const previousActive = project.sources.find(
    (item) => item.manuscriptChapterId === chapter.id && (item.state || "active") === "active",
  );
  const sourceId = newId("src");
  const source = buildSource({
    id: sourceId,
    ordinal: sourceOrdinalFromId(sourceId),
    label: `${chapter.title} · 분석본 v${chapter.version}`,
    kind: "manuscript",
    text: chapter.content || "",
    createdAt: Date.now(),
  });
  source.manuscriptChapterId = chapter.id;
  source.manuscriptRevisionId = revision.id;
  source.lineageKey = `chapter:${chapter.id}`;
  source.state = "active";
  source.manuscriptVersion = chapter.version;
  const analysisSnapshot = { ...project, sources: project.sources.concat(source) };
  const extraction = await runExtract(analysisSnapshot, source);
  const saved = await saveAnalysisWithRetry(id, auth.actor.userId, {
    chapterId,
    analyzedVersion: chapter.version,
    revision,
    source,
    candidates: extraction.candidates,
  });
  if (!saved) return NextResponse.json({ error: "작품을 찾을 수 없습니다." }, { status: 404 });
  const revalidationCount = saved.candidates.filter(
    (candidate) => candidate.status === "needs_revalidation" && candidate.revalidationReason === "source-superseded",
  ).length;
  const activeSource = saved.sources.find((item) => item.id === source.id);
  return NextResponse.json({
    project: stripManuscriptBodies(saved),
    chapter: findChapter(saved, chapterId),
    revision,
    source: activeSource || source,
    candidates: extraction.candidates,
    revalidationCount,
    supersededSourceId: previousActive?.id,
    activeSourceId: source.id,
    coverage: {
      totalCharacters: (chapter.content || "").length,
      analyzedCharacters: (chapter.content || "").length,
      failedRanges: [],
    },
    provider: extraction.provider,
    fallback: extraction.fallback,
    fallbackReason: extraction.fallbackReason,
  });
}

export const POST = trackRoute("chapter.analyzed", handlePOST, {
  responseJson: true,
  props: ({ responseBody }) => ({
    provider: field(responseBody, "provider"),
    fallback: field(responseBody, "fallback"),
    fallbackReason: field(responseBody, "fallbackReason"),
    candidates: lengthOf(field(responseBody, "candidates")),
    chars: field(responseBody, "coverage", "totalCharacters"),
    revalidations: field(responseBody, "revalidationCount"),
    reanalysis: Boolean(field(responseBody, "supersededSourceId")),
  }),
});
