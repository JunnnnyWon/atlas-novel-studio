import { NextResponse } from "next/server";
import { guardAtlas2MutationOrigin, requireAtlas2Project } from "@/lib/atlas2/access";
import { getProject, newId, saveProject } from "@/lib/atlas2/store";
import { toProjectMetadata } from "@/lib/atlas2/project-view";
import type { ManuscriptChapter } from "@/lib/atlas2/types";
import { field, lengthOf, trackRoute } from "@/lib/atlas-route-tracking";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function handlePOST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const originResponse = guardAtlas2MutationOrigin(request);
  if (originResponse) return originResponse;
  const auth = await requireAtlas2Project(request, id, "write");
  if (!auth.ok) return auth.response;
  const project = await getProject(id);
  if (!project) return NextResponse.json({ error: "작품을 찾을 수 없습니다." }, { status: 404 });
  let body: { title?: string };
  try {
    body = await request.json();
  } catch {
    body = {};
  }
  const now = Date.now();
  const chapter: ManuscriptChapter = {
    id: newId("chapter"),
    title: (body.title || `${project.manuscripts.length + 1}화`).trim().slice(0, 120) || "새 회차",
    order: project.manuscripts.length,
    content: "",
    version: 1,
    createdAt: now,
    updatedAt: now,
  };
  project.manuscripts.push(chapter);
  return NextResponse.json({ project: toProjectMetadata(await saveProject(project, auth.actor.userId)), chapter }, { status: 201 });
}

export const POST = trackRoute("chapter.created", handlePOST, {
  responseJson: true,
  ids: ({ responseBody }) => ({ chapterId: field(responseBody, "chapter", "id") }),
  props: ({ responseBody }) => ({ chapterCount: lengthOf(field(responseBody, "project", "manuscripts")) }),
});
