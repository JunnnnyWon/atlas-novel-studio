import { NextResponse } from "next/server";
import { guardAtlas2MutationOrigin, requireAtlas2Project } from "@/lib/atlas2/access";
import { mergeAdjacentChapters } from "@/lib/atlas2/manuscript";
import { toProjectMetadata } from "@/lib/atlas2/project-view";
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
  let body: { withChapterId?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "본문(JSON)을 읽지 못했습니다." }, { status: 400 });
  }
  if (!body.withChapterId) {
    return NextResponse.json({ error: "합칠 회차를 고르세요." }, { status: 400 });
  }
  const result = mergeAdjacentChapters(project, chapterId, body.withChapterId);
  if (!result.ok) {
    return NextResponse.json(
      { error: result.reason === "not-adjacent" ? "이웃한 회차만 합칠 수 있습니다." : "회차를 찾을 수 없습니다." },
      { status: 400 },
    );
  }
  return NextResponse.json({
    project: toProjectMetadata(await saveProject(project, auth.actor.userId)),
    chapter: { id: result.chapter.id, version: result.chapter.version, updatedAt: result.chapter.updatedAt },
  });
}

export const POST = trackRoute("chapter.merged", handlePOST);
