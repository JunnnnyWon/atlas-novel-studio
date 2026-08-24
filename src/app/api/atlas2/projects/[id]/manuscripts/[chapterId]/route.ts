import { NextResponse } from "next/server";
import { guardAtlas2MutationOrigin, requireAtlas2Project } from "@/lib/atlas2/access";
import { findChapter, updateChapter } from "@/lib/atlas2/manuscript";
import { Atlas2WriteConflictError, getProject, saveProject } from "@/lib/atlas2/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteParams = { params: Promise<{ id: string; chapterId: string }> };

export async function PATCH(request: Request, { params }: RouteParams) {
  const { id, chapterId } = await params;
  const originResponse = guardAtlas2MutationOrigin(request);
  if (originResponse) return originResponse;
  const auth = await requireAtlas2Project(request, id, "write");
  if (!auth.ok) return auth.response;
  const project = await getProject(id);
  if (!project) return NextResponse.json({ error: "작품을 찾을 수 없습니다." }, { status: 404 });
  let body: {
    baseVersion?: number;
    title?: string;
    content?: string;
    contentRich?: Record<string, unknown> | null;
    order?: number;
    checkpoint?: "ai-apply" | "manual";
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "본문(JSON)을 읽지 못했습니다." }, { status: 400 });
  }
  if (!Number.isInteger(body.baseVersion)) return NextResponse.json({ error: "기준 버전이 필요합니다." }, { status: 400 });
  if (typeof body.content === "string" && body.content.length > 500_000) {
    return NextResponse.json({ error: "한 회차 원고는 50만 자까지 저장할 수 있습니다." }, { status: 413 });
  }
  const result = updateChapter({
    project,
    chapterId,
    baseVersion: body.baseVersion!,
    title: body.title,
    content: body.content,
    contentRich: body.contentRich,
    order: body.order,
    checkpoint: body.checkpoint,
  });
  if (!result.ok) {
    const status = result.reason === "version-conflict" ? 409 : 404;
    const error = result.reason === "version-conflict"
      ? "다른 창에서 원고가 수정되었습니다. 작품을 다시 열어 최신 내용을 확인하세요."
      : "회차를 찾을 수 없습니다.";
    return NextResponse.json({ error }, { status });
  }
  try {
    return NextResponse.json({ project: await saveProject(project, auth.actor.userId), chapter: result.chapter });
  } catch (error) {
    if (error instanceof Atlas2WriteConflictError) {
      return NextResponse.json({ error: "다른 창에서 작품이 수정되었습니다. 최신 내용을 다시 불러오세요." }, { status: 409 });
    }
    throw error;
  }
}

export async function DELETE(request: Request, { params }: RouteParams) {
  const { id, chapterId } = await params;
  const originResponse = guardAtlas2MutationOrigin(request);
  if (originResponse) return originResponse;
  const auth = await requireAtlas2Project(request, id, "write");
  if (!auth.ok) return auth.response;
  const project = await getProject(id);
  if (!project) return NextResponse.json({ error: "작품을 찾을 수 없습니다." }, { status: 404 });
  const chapter = findChapter(project, chapterId);
  if (!chapter) return NextResponse.json({ error: "회차를 찾을 수 없습니다." }, { status: 404 });
  project.manuscripts = project.manuscripts
    .filter((item) => item.id !== chapterId)
    .map((item, index) => ({ ...item, order: index }));
  project.manuscriptRevisions = project.manuscriptRevisions.filter((item) => item.chapterId !== chapterId);
  return NextResponse.json({ project: await saveProject(project, auth.actor.userId) });
}
