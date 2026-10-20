import { NextResponse } from "next/server";
import { requireAtlas2Project } from "@/lib/atlas2/access";
import { findChapter } from "@/lib/atlas2/manuscript";
import { revisionSummaries } from "@/lib/atlas2/revision-history";
import { getProject } from "@/lib/atlas2/store";
import { field, lengthOf, trackRoute } from "@/lib/atlas-route-tracking";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteParams = { params: Promise<{ id: string; chapterId: string }> };

/** Saved versions of one chapter, newest first, without bodies. */
async function handleGET(request: Request, { params }: RouteParams) {
  const { id, chapterId } = await params;
  const auth = await requireAtlas2Project(request, id, "read");
  if (!auth.ok) return auth.response;
  const project = await getProject(id);
  if (!project) return NextResponse.json({ error: "작품을 찾을 수 없습니다." }, { status: 404 });
  if (!findChapter(project, chapterId)) return NextResponse.json({ error: "회차를 찾을 수 없습니다." }, { status: 404 });
  return NextResponse.json({ revisions: revisionSummaries(project.manuscriptRevisions, chapterId) });
}

export const GET = trackRoute("version.history_opened", handleGET, {
  responseJson: true,
  props: ({ responseBody }) => ({ revisions: lengthOf(field(responseBody, "revisions")) }),
});
