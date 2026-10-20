import { NextResponse } from "next/server";
import { requireAtlas2Project } from "@/lib/atlas2/access";
import { getProject } from "@/lib/atlas2/store";
import { trackRoute } from "@/lib/atlas-route-tracking";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteParams = { params: Promise<{ id: string; chapterId: string; revisionId: string }> };

/** One saved version with its body, used to preview and restore. */
async function handleGET(request: Request, { params }: RouteParams) {
  const { id, chapterId, revisionId } = await params;
  const auth = await requireAtlas2Project(request, id, "read");
  if (!auth.ok) return auth.response;
  const project = await getProject(id);
  if (!project) return NextResponse.json({ error: "작품을 찾을 수 없습니다." }, { status: 404 });
  const revision = project.manuscriptRevisions.find((item) => item.id === revisionId && item.chapterId === chapterId);
  if (!revision) return NextResponse.json({ error: "저장된 버전을 찾을 수 없습니다." }, { status: 404 });
  return NextResponse.json({ revision });
}

export const GET = trackRoute("version.previewed", handleGET);
