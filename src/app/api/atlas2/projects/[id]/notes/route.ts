import { NextResponse } from "next/server";
import { guardAtlas2MutationOrigin, requireAtlas2Project } from "@/lib/atlas2/access";
import { createManuscriptNote, listManuscriptNotes } from "@/lib/atlas2/collaboration";
import { findChapter } from "@/lib/atlas2/manuscript";
import { getProject } from "@/lib/atlas2/store";
import { trackRoute } from "@/lib/atlas-route-tracking";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const auth = await requireAtlas2Project(request, id, "read");
  if (!auth.ok) return auth.response;
  const chapterId = new URL(request.url).searchParams.get("chapterId") || undefined;
  return NextResponse.json({ notes: await listManuscriptNotes(id, chapterId) });
}

async function handlePOST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const originResponse = guardAtlas2MutationOrigin(request);
  if (originResponse) return originResponse;
  const auth = await requireAtlas2Project(request, id, "read");
  if (!auth.ok) return auth.response;
  const project = await getProject(id);
  if (!project) return NextResponse.json({ error: "작품을 찾을 수 없습니다." }, { status: 404 });
  let body: {
    chapterId?: string;
    start?: number;
    end?: number;
    kind?: "comment" | "suggestion";
    body?: string;
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "본문(JSON)을 읽지 못했습니다." }, { status: 400 });
  }
  if (!body.chapterId || typeof body.start !== "number" || typeof body.end !== "number") {
    return NextResponse.json({ error: "댓글 위치를 지정하세요." }, { status: 400 });
  }
  if (body.kind !== "comment" && body.kind !== "suggestion") {
    return NextResponse.json({ error: "댓글 또는 제안을 선택하세요." }, { status: 400 });
  }
  const text = (body.body || "").trim();
  if (text.length < 1) return NextResponse.json({ error: "내용을 입력하세요." }, { status: 400 });
  const chapter = findChapter(project, body.chapterId);
  if (!chapter) return NextResponse.json({ error: "회차를 찾을 수 없습니다." }, { status: 404 });
  const content = chapter.content || "";
  const start = Math.max(0, Math.min(body.start, content.length));
  const end = Math.max(start, Math.min(body.end, content.length));
  const note = await createManuscriptNote({
    projectId: id,
    chapterId: chapter.id,
    start,
    end,
    kind: body.kind,
    body: text,
    selectedText: content.slice(start, end),
    chapterVersion: chapter.version,
    authorId: auth.actor.userId,
    content,
  });
  return NextResponse.json({ note }, { status: 201 });
}

export const POST = trackRoute("note.created", handlePOST);
