import { NextResponse } from "next/server";
import { guardAtlas2MutationOrigin, requireAtlas2Project } from "@/lib/atlas2/access";
import { runManuscriptOverview } from "@/lib/atlas2/ai";
import { Atlas2WriteConflictError, getProject, saveProject } from "@/lib/atlas2/store";
import type { OverviewSuggestion, Project } from "@/lib/atlas2/types";
import { field, trackRoute } from "@/lib/atlas-route-tracking";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const INSUFFICIENT_MANUSCRIPT = "개요를 제안할 원고가 충분하지 않습니다.";

async function saveOverviewWithRetry(
  projectId: string,
  actorId: string,
  apply: (latest: Project) => Project,
): Promise<Project | null> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const latest = await getProject(projectId);
    if (!latest) return null;
    try {
      return await saveProject(apply(latest), actorId);
    } catch (error) {
      if (!(error instanceof Atlas2WriteConflictError) || attempt === 2) throw error;
    }
  }
  return null;
}

async function handlePOST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const originResponse = guardAtlas2MutationOrigin(request);
  if (originResponse) return originResponse;
  const auth = await requireAtlas2Project(request, id, "write");
  if (!auth.ok) return auth.response;
  const project = await getProject(id);
  if (!project) return NextResponse.json({ error: "작품을 찾을 수 없습니다." }, { status: 404 });
  if (project.creationMode !== "manuscript") {
    return NextResponse.json({ error: "원고 프로젝트에서만 개요를 제안할 수 있습니다." }, { status: 400 });
  }

  const run = await runManuscriptOverview(project);
  const latest = await getProject(id);
  if (!latest) return NextResponse.json({ error: "작품을 찾을 수 없습니다." }, { status: 404 });
  if (!run.ok) {
    if (run.reason === INSUFFICIENT_MANUSCRIPT) {
      latest.overviewStatus = "empty";
      latest.overviewSuggestion = undefined;
      return NextResponse.json({ project: latest, error: run.reason, retryable: true });
    }
    const saved = await saveOverviewWithRetry(id, auth.actor.userId, (current) => {
      current.overviewStatus = "failed";
      current.overviewSuggestion = undefined;
      return current;
    });
    if (!saved) return NextResponse.json({ error: "작품을 찾을 수 없습니다." }, { status: 404 });
    return NextResponse.json({ project: saved, error: run.reason }, { status: 503 });
  }
  const suggestion: OverviewSuggestion = run.suggestion;
  const saved = await saveOverviewWithRetry(id, auth.actor.userId, (current) => {
    current.overviewStatus = "suggested";
    current.overviewSuggestion = suggestion;
    return current;
  });
  if (!saved) return NextResponse.json({ error: "작품을 찾을 수 없습니다." }, { status: 404 });
  return NextResponse.json({ project: saved, suggestion });
}

export const POST = trackRoute("overview.suggested", handlePOST, {
  responseJson: true,
  props: ({ responseBody }) => ({ error: field(responseBody, "error"), retryable: field(responseBody, "retryable") }),
});
