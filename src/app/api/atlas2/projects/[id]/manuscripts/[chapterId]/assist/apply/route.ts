import { NextResponse } from "next/server";
import { guardAtlas2MutationOrigin, requireAtlas2Project } from "@/lib/atlas2/access";
import { ASSIST_STALE_MESSAGE, validateAssistApply } from "@/lib/atlas2/assist-apply";
import { deleteAssistSnapshot, getAssistSnapshot } from "@/lib/atlas2/assist-store";
import { recordAuditEvent } from "@/lib/atlas2/collaboration";
import { findChapter, updateChapter } from "@/lib/atlas2/manuscript";
import { getProject, saveProject } from "@/lib/atlas2/store";
import type { ManuscriptRichContent } from "@/lib/atlas2/types";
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
  const chapter = findChapter(project, chapterId);
  if (!chapter) return NextResponse.json({ error: "회차를 찾을 수 없습니다." }, { status: 404 });
  let body: {
    suggestionId?: string;
    alternative?: string;
    contentRich?: ManuscriptRichContent | null;
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "본문(JSON)을 읽지 못했습니다." }, { status: 400 });
  }
  if (!body.suggestionId || typeof body.alternative !== "string") {
    return NextResponse.json({ error: ASSIST_STALE_MESSAGE }, { status: 409 });
  }
  const snapshot = await getAssistSnapshot(id, body.suggestionId);
  if (!snapshot) return NextResponse.json({ error: ASSIST_STALE_MESSAGE }, { status: 409 });
  const check = validateAssistApply({
    snapshot,
    chapterId,
    chapterVersion: chapter.version,
    chapterContent: chapter.content || "",
    alternative: body.alternative,
  });
  if (!check.ok) return NextResponse.json({ error: ASSIST_STALE_MESSAGE }, { status: 409 });
  const result = updateChapter({
    project,
    chapterId,
    baseVersion: chapter.version,
    content: check.nextContent,
    contentRich: body.contentRich,
    checkpoint: "ai-apply",
  });
  if (!result.ok) return NextResponse.json({ error: ASSIST_STALE_MESSAGE }, { status: 409 });
  await saveProject(project, auth.actor.userId);
  await deleteAssistSnapshot(snapshot.suggestionId);
  await recordAuditEvent({
    projectId: id,
    actorId: auth.actor.userId,
    action: "assist.apply",
    chapterId,
    rangeHash: snapshot.selectedTextHash,
  });
  return NextResponse.json({
    chapter: { id: result.chapter.id, version: result.chapter.version, updatedAt: result.chapter.updatedAt },
    serverVersion: result.chapter.version,
  });
}

export const POST = trackRoute("assist.applied", handlePOST);
