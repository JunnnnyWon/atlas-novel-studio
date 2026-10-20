import { NextResponse } from "next/server";
import { guardAtlas2MutationOrigin, requireAtlas2Project } from "@/lib/atlas2/access";
import { listReviewPage } from "@/lib/atlas2/project-pages";
import { removeReview } from "@/lib/atlas2/review-issues";
import { getProject, saveProject } from "@/lib/atlas2/store";
import { trackRoute } from "@/lib/atlas-route-tracking";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const auth = await requireAtlas2Project(request, id, "read");
  if (!auth.ok) return auth.response;
  const page = await listReviewPage(id, new URL(request.url).searchParams.get("cursor"));
  if (!page) return NextResponse.json({ error: "작품을 찾을 수 없습니다." }, { status: 404 });
  return NextResponse.json(page);
}

async function handleDELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const originResponse = guardAtlas2MutationOrigin(request);
  if (originResponse) return originResponse;
  const auth = await requireAtlas2Project(request, id, "write");
  if (!auth.ok) return auth.response;
  const project = await getProject(id);
  if (!project) return NextResponse.json({ error: "작품을 찾을 수 없습니다." }, { status: 404 });
  const reviewId = new URL(request.url).searchParams.get("reviewId")?.trim();
  if (!reviewId) return NextResponse.json({ error: "지울 점검 결과를 고르세요." }, { status: 400 });
  if (!removeReview(project, reviewId)) {
    return NextResponse.json({ error: "점검 결과를 찾을 수 없습니다." }, { status: 404 });
  }
  await saveProject(project, auth.actor.userId);
  return NextResponse.json({ ok: true });
}

export const DELETE = trackRoute("review.deleted", handleDELETE);
