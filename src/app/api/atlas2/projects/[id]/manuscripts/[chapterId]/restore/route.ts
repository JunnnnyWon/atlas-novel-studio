import { NextResponse } from "next/server";
import { guardAtlas2MutationOrigin, requireAtlas2Project } from "@/lib/atlas2/access";
import { restoreChapter } from "@/lib/atlas2/source-lifecycle";
import { getProject, saveProject } from "@/lib/atlas2/store";
import { trackRoute } from "@/lib/atlas-route-tracking";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function handlePOST(
  request: Request,
  { params }: { params: Promise<{ id: string; chapterId: string }> },
) {
  const { id, chapterId } = await params;
  const originResponse = guardAtlas2MutationOrigin(request);
  if (originResponse) return originResponse;
  const auth = await requireAtlas2Project(request, id, "write");
  if (!auth.ok) return auth.response;
  const project = await getProject(id);
  if (!project) return NextResponse.json({ error: "작품을 찾을 수 없습니다." }, { status: 404 });
  if (!restoreChapter(project, chapterId)) {
    return NextResponse.json({ error: "복원할 회차를 찾을 수 없습니다." }, { status: 404 });
  }
  return NextResponse.json({ project: await saveProject(project, auth.actor.userId) });
}

export const POST = trackRoute("chapter.restored", handlePOST);
