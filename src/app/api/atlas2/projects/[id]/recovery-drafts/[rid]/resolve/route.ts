import { NextResponse } from "next/server";
import { guardAtlas2MutationOrigin, requireAtlas2Project } from "@/lib/atlas2/access";
import { findChapter, updateChapter } from "@/lib/atlas2/manuscript";
import { getRecoveryDraft, resolveRecoveryDraft } from "@/lib/atlas2/recovery-drafts";
import { getProject, saveProject } from "@/lib/atlas2/store";
import type { ManuscriptRichContent } from "@/lib/atlas2/types";
import { field, trackRoute } from "@/lib/atlas-route-tracking";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function handlePOST(
  request: Request,
  { params }: { params: Promise<{ id: string; rid: string }> },
) {
  const { id, rid } = await params;
  const originResponse = guardAtlas2MutationOrigin(request);
  if (originResponse) return originResponse;
  const auth = await requireAtlas2Project(request, id, "write");
  if (!auth.ok) return auth.response;
  const draft = await getRecoveryDraft(id, rid);
  if (!draft || draft.status !== "open") {
    return NextResponse.json({ error: "복구 초안을 찾을 수 없습니다." }, { status: 404 });
  }
  let body: {
    resolution?: "keep-local" | "use-server" | "merged";
    title?: string;
    content?: string;
    contentRich?: ManuscriptRichContent | null;
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "본문(JSON)을 읽지 못했습니다." }, { status: 400 });
  }
  const resolution = body.resolution;
  if (resolution !== "keep-local" && resolution !== "use-server" && resolution !== "merged") {
    return NextResponse.json({ error: "해결 방법을 선택하세요." }, { status: 400 });
  }
  if (resolution === "use-server") {
    await resolveRecoveryDraft(id, rid, "discarded");
    return NextResponse.json({ ok: true, resolution });
  }
  const project = await getProject(id);
  if (!project) return NextResponse.json({ error: "작품을 찾을 수 없습니다." }, { status: 404 });
  const chapter = findChapter(project, draft.chapterId);
  if (!chapter) return NextResponse.json({ error: "회차를 찾을 수 없습니다." }, { status: 404 });
  const title = typeof body.title === "string" ? body.title : draft.title;
  const content = typeof body.content === "string" ? body.content : draft.content;
  const contentRich = body.contentRich !== undefined ? body.contentRich : draft.contentRich;
  const result = updateChapter({
    project,
    chapterId: chapter.id,
    baseVersion: chapter.version,
    title,
    content,
    contentRich,
    checkpoint: "conflict-recovery",
  });
  if (!result.ok) {
    return NextResponse.json({ error: "version-conflict" }, { status: 409 });
  }
  await saveProject(project, auth.actor.userId);
  await resolveRecoveryDraft(id, rid, "merged");
  return NextResponse.json({
    ok: true,
    resolution,
    chapter: { id: result.chapter.id, version: result.chapter.version, updatedAt: result.chapter.updatedAt },
    serverVersion: result.chapter.version,
  });
}

export const POST = trackRoute("recovery.resolved", handlePOST, {
  requestJson: true,
  props: ({ requestBody }) => ({ resolution: field(requestBody, "resolution") }),
});
