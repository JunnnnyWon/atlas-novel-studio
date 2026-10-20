import { NextResponse } from "next/server";
import { guardAtlas2MutationOrigin, requireAtlas2Project } from "@/lib/atlas2/access";
import { selectedTextHash } from "@/lib/atlas2/checksum";
import {
  getManuscriptNote,
  recordAuditEvent,
  updateManuscriptNoteStatus,
} from "@/lib/atlas2/collaboration";
import { replaceExactRange } from "@/lib/atlas2/assist-apply";
import { findChapter, updateChapter } from "@/lib/atlas2/manuscript";
import { getProject, saveProject } from "@/lib/atlas2/store";
import type { ManuscriptRichContent } from "@/lib/atlas2/types";
import { trackRoute } from "@/lib/atlas-route-tracking";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const STALE = "선택한 문장이 바뀌어 제안을 적용할 수 없습니다.";

async function handlePOST(
  request: Request,
  { params }: { params: Promise<{ id: string; noteId: string }> },
) {
  const { id, noteId } = await params;
  const originResponse = guardAtlas2MutationOrigin(request);
  if (originResponse) return originResponse;
  const auth = await requireAtlas2Project(request, id, "write");
  if (!auth.ok) return auth.response;
  const project = await getProject(id);
  if (!project) return NextResponse.json({ error: "작품을 찾을 수 없습니다." }, { status: 404 });
  const note = await getManuscriptNote(id, noteId);
  if (!note || note.kind !== "suggestion" || note.status !== "open") {
    return NextResponse.json({ error: "수락할 제안이 없습니다." }, { status: 404 });
  }
  const chapter = findChapter(project, note.chapterId);
  if (!chapter) return NextResponse.json({ error: "회차를 찾을 수 없습니다." }, { status: 404 });
  let body: { contentRich?: Record<string, unknown> | null } = {};
  try {
    body = await request.json();
  } catch {
    body = {};
  }
  const current = (chapter.content || "").slice(note.start, note.end);
  if (current !== note.selectedText || selectedTextHash(current) !== note.selectedTextHash) {
    return NextResponse.json({ error: STALE }, { status: 409 });
  }
  const nextContent = replaceExactRange(chapter.content || "", note.start, note.end, note.body);
  const result = updateChapter({
    project,
    chapterId: chapter.id,
    baseVersion: chapter.version,
    content: nextContent,
    contentRich: body.contentRich as ManuscriptRichContent | null | undefined,
    checkpoint: "manual",
  });
  if (!result.ok) return NextResponse.json({ error: STALE }, { status: 409 });
  await saveProject(project, auth.actor.userId);
  await updateManuscriptNoteStatus(id, noteId, "accepted");
  await recordAuditEvent({
    projectId: id,
    actorId: auth.actor.userId,
    action: "note.accept",
    chapterId: chapter.id,
    rangeHash: note.selectedTextHash,
  });
  return NextResponse.json({
    ok: true,
    chapter: { id: result.chapter.id, version: result.chapter.version, updatedAt: result.chapter.updatedAt },
  });
}

async function handlePATCH(
  request: Request,
  { params }: { params: Promise<{ id: string; noteId: string }> },
) {
  const { id, noteId } = await params;
  const originResponse = guardAtlas2MutationOrigin(request);
  if (originResponse) return originResponse;
  const auth = await requireAtlas2Project(request, id, "write");
  if (!auth.ok) return auth.response;
  let body: { status?: "dismissed" };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "본문(JSON)을 읽지 못했습니다." }, { status: 400 });
  }
  if (body.status !== "dismissed") {
    return NextResponse.json({ error: "제안을 닫으려면 dismissed를 보내세요." }, { status: 400 });
  }
  const note = await updateManuscriptNoteStatus(id, noteId, "dismissed");
  if (!note) return NextResponse.json({ error: "댓글을 찾을 수 없습니다." }, { status: 404 });
  return NextResponse.json({ note });
}

export const POST = trackRoute("note.acted", handlePOST);

export const PATCH = trackRoute("note.updated", handlePATCH);
