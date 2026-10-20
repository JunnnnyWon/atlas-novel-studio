import { NextResponse } from "next/server";
import { guardAtlas2MutationOrigin, requireAtlas2Project } from "@/lib/atlas2/access";
import { splitChapterAtMany, type SplitChapterFailure } from "@/lib/atlas2/manuscript";
import { toProjectMetadata } from "@/lib/atlas2/project-view";
import { Atlas2WriteConflictError, getProject, saveProject } from "@/lib/atlas2/store";
import { field, lengthOf, trackRoute } from "@/lib/atlas-route-tracking";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const FAILURE: Record<SplitChapterFailure, { status: number; error: string }> = {
  "not-found": { status: 404, error: "회차를 찾을 수 없습니다." },
  "version-conflict": { status: 409, error: "다른 곳에서 이 회차가 바뀌었습니다. 새로고침한 뒤 다시 나눠 주세요." },
  "invalid-position": { status: 400, error: "회차 첫 문단과 마지막 문단 사이에서만 나눌 수 있습니다." },
  "empty-part": { status: 400, error: "나눈 두 회차 모두에 본문이 있어야 합니다." },
};

/** Split a chapter in two at the writer's cursor (a top-level paragraph boundary). */
async function handlePOST(
  request: Request,
  { params }: { params: Promise<{ id: string; chapterId: string }> },
) {
  const { id, chapterId } = await params;
  const originResponse = guardAtlas2MutationOrigin(request);
  if (originResponse) return originResponse;
  const auth = await requireAtlas2Project(request, id, "write");
  if (!auth.ok) return auth.response;

  // { baseVersion, blockIndex } splits once; { baseVersion, blockIndexes: [...] } splits at every position at once.
  let body: { baseVersion?: unknown; blockIndex?: unknown; blockIndexes?: unknown; title?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "본문(JSON)을 읽지 못했습니다." }, { status: 400 });
  }
  const blockIndexes = Array.isArray(body.blockIndexes) ? body.blockIndexes : [body.blockIndex];
  if (typeof body.baseVersion !== "number" || blockIndexes.length === 0 || !blockIndexes.every((value) => typeof value === "number")) {
    return NextResponse.json({ error: "나눌 위치를 다시 골라 주세요." }, { status: 400 });
  }

  const project = await getProject(id);
  if (!project) return NextResponse.json({ error: "작품을 찾을 수 없습니다." }, { status: 404 });
  const result = splitChapterAtMany(project, {
    chapterId,
    baseVersion: body.baseVersion,
    blockIndexes: blockIndexes as number[],
    titles: typeof body.title === "string" ? [body.title] : undefined,
  });
  if (!result.ok) {
    const failure = FAILURE[result.reason];
    return NextResponse.json({ error: failure.error }, { status: failure.status });
  }
  try {
    const saved = await saveProject(project, auth.actor.userId);
    return NextResponse.json({
      project: toProjectMetadata(saved),
      chapter: { id: result.chapter.id, version: result.chapter.version, updatedAt: result.chapter.updatedAt },
      created: { id: result.created[0].id, title: result.created[0].title, order: result.created[0].order },
      createdAll: result.created.map((item) => ({ id: item.id, title: item.title, order: item.order })),
    });
  } catch (error) {
    if (error instanceof Atlas2WriteConflictError) {
      return NextResponse.json({ error: FAILURE["version-conflict"].error }, { status: 409 });
    }
    throw error;
  }
}

export const POST = trackRoute("chapter.split", handlePOST, {
  requestJson: true,
  responseJson: true,
  props: ({ requestBody, responseBody }) => ({
    blockIndex: field(requestBody, "blockIndex"),
    parts: lengthOf(field(responseBody, "createdAll")),
    batch: Array.isArray(field(requestBody, "blockIndexes")),
    headingTitle: /화|회|EP\.|프롤로그|에필로그|외전/.test(String(field(responseBody, "created", "title") ?? "")),
    newOrder: field(responseBody, "created", "order"),
  }),
});
