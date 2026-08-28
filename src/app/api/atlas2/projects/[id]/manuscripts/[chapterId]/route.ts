import { NextResponse } from "next/server";
import { guardAtlas2MutationOrigin, requireAtlas2Project } from "@/lib/atlas2/access";
import { findChapter, updateChapter } from "@/lib/atlas2/manuscript";
import { createRecoveryDraft, recoveryFeatureOn } from "@/lib/atlas2/recovery-drafts";
import { softDeleteChapter } from "@/lib/atlas2/source-lifecycle";
import { Atlas2WriteConflictError, getChapterRecord, getProject, saveProject } from "@/lib/atlas2/store";
import type { ChapterWorkflowStatus, ManuscriptRichContent } from "@/lib/atlas2/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteParams = { params: Promise<{ id: string; chapterId: string }> };

export async function GET(request: Request, { params }: RouteParams) {
  const { id, chapterId } = await params;
  const auth = await requireAtlas2Project(request, id, "read");
  if (!auth.ok) return auth.response;
  const chapter = await getChapterRecord(id, chapterId);
  if (!chapter || chapter.deletedAt) return NextResponse.json({ error: "회차를 찾을 수 없습니다." }, { status: 404 });
  return NextResponse.json({ chapter });
}

function slimChapter(chapter: {
  id: string;
  version: number;
  updatedAt: number;
  order?: number;
  workflowStatus?: string;
  targetCharacters?: number;
  deadlineAt?: number;
  publishedAt?: number;
  povCharacter?: string;
  chapterGoal?: string;
  authorNote?: string;
  hookNote?: string;
}) {
  return {
    chapter: {
      id: chapter.id,
      version: chapter.version,
      updatedAt: chapter.updatedAt,
      order: chapter.order,
      workflowStatus: chapter.workflowStatus,
      targetCharacters: chapter.targetCharacters,
      deadlineAt: chapter.deadlineAt,
      publishedAt: chapter.publishedAt,
      povCharacter: chapter.povCharacter,
      chapterGoal: chapter.chapterGoal,
      authorNote: chapter.authorNote,
      hookNote: chapter.hookNote,
    },
    serverVersion: chapter.version,
  };
}

async function conflictResponse(input: {
  projectId: string;
  chapterId: string;
  actorId: string;
  deviceId?: string;
  baseVersion: number;
  title: string;
  content: string;
  contentRich: ManuscriptRichContent | null;
  serverChapter: { id: string; title: string; content: string; contentRich?: ManuscriptRichContent | null; version: number; updatedAt: number };
}) {
  let recoveryDraftId: string | undefined;
  if (recoveryFeatureOn()) {
    const draft = await createRecoveryDraft({
      projectId: input.projectId,
      chapterId: input.chapterId,
      actorId: input.actorId,
      deviceId: input.deviceId,
      baseVersion: input.baseVersion,
      serverVersion: input.serverChapter.version,
      title: input.title,
      content: input.content,
      contentRich: input.contentRich,
    });
    recoveryDraftId = draft.id;
  }
  return NextResponse.json({
    error: "version-conflict",
    recoveryDraftId,
    serverChapter: {
      id: input.serverChapter.id,
      title: input.serverChapter.title,
      content: input.serverChapter.content,
      contentRich: input.serverChapter.contentRich ?? null,
      version: input.serverChapter.version,
      updatedAt: input.serverChapter.updatedAt,
    },
  }, { status: 409 });
}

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
    checkpoint?: "ai-apply" | "manual" | "autosave-checkpoint" | "conflict-recovery";
    deviceId?: string;
    workflowStatus?: ChapterWorkflowStatus;
    targetCharacters?: number | null;
    deadlineAt?: number | null;
    publishedAt?: number | null;
    povCharacter?: string | null;
    chapterGoal?: string | null;
    authorNote?: string | null;
    hookNote?: string | null;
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
  const current = findChapter(project, chapterId);
  const result = updateChapter({
    project,
    chapterId,
    baseVersion: body.baseVersion!,
    title: body.title,
    content: body.content,
    contentRich: body.contentRich,
    order: body.order,
    checkpoint: body.checkpoint,
    workflowStatus: body.workflowStatus,
    targetCharacters: body.targetCharacters,
    deadlineAt: body.deadlineAt,
    publishedAt: body.publishedAt,
    povCharacter: body.povCharacter,
    chapterGoal: body.chapterGoal,
    authorNote: body.authorNote,
    hookNote: body.hookNote,
  });
  if (!result.ok) {
    if (result.reason === "version-conflict" && current) {
      return conflictResponse({
        projectId: id,
        chapterId,
        actorId: auth.actor.userId,
        deviceId: body.deviceId || request.headers.get("x-atlas-device-id") || undefined,
        baseVersion: body.baseVersion!,
        title: typeof body.title === "string" ? body.title : current.title,
        content: typeof body.content === "string" ? body.content : (current.content || ""),
        contentRich: body.contentRich === undefined ? (current.contentRich ?? null) : body.contentRich,
        serverChapter: { ...current, content: current.content || "" },
      });
    }
    return NextResponse.json({ error: "회차를 찾을 수 없습니다." }, { status: 404 });
  }
  try {
    await saveProject(project, auth.actor.userId);
    return NextResponse.json(slimChapter(result.chapter));
  } catch (error) {
    if (error instanceof Atlas2WriteConflictError) {
      const latest = await getProject(id);
      const serverChapter = latest ? findChapter(latest, chapterId) : current;
      if (serverChapter) {
        return conflictResponse({
          projectId: id,
          chapterId,
          actorId: auth.actor.userId,
          deviceId: body.deviceId || request.headers.get("x-atlas-device-id") || undefined,
          baseVersion: body.baseVersion!,
          title: typeof body.title === "string" ? body.title : serverChapter.title,
          content: typeof body.content === "string" ? body.content : (serverChapter.content || ""),
          contentRich: body.contentRich === undefined ? (serverChapter.contentRich ?? null) : body.contentRich,
          serverChapter: { ...serverChapter, content: serverChapter.content || "" },
        });
      }
      return NextResponse.json({ error: "version-conflict" }, { status: 409 });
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
  const chapter = findChapter(project, chapterId, { includeDeleted: true });
  if (!chapter) return NextResponse.json({ error: "회차를 찾을 수 없습니다." }, { status: 404 });
  const permanent = new URL(request.url).searchParams.get("permanent") === "1";
  if (permanent) {
    if (auth.role !== "owner") {
      return NextResponse.json({ error: "영구 삭제는 작품 관리자만 할 수 있습니다." }, { status: 403 });
    }
    project.manuscripts = project.manuscripts
      .filter((item) => item.id !== chapterId)
      .map((item, index) => ({ ...item, order: item.deletedAt ? item.order : index }));
    const live = project.manuscripts.filter((item) => !item.deletedAt);
    live.forEach((item, index) => { item.order = index; });
    project.manuscriptRevisions = project.manuscriptRevisions.filter((item) => item.chapterId !== chapterId);
  } else {
    const result = softDeleteChapter(project, chapterId);
    if (!result.ok) return NextResponse.json({ error: "회차를 찾을 수 없습니다." }, { status: 404 });
  }
  return NextResponse.json({ project: await saveProject(project, auth.actor.userId) });
}
