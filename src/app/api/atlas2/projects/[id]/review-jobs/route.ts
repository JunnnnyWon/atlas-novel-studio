import { NextResponse } from "next/server";
import { guardAtlas2MutationOrigin, requireAtlas2Project } from "@/lib/atlas2/access";
import { findChapter } from "@/lib/atlas2/manuscript";
import { approvedCanonCount, createReviewJob, processReviewJob, revalidationExcludedCount } from "@/lib/atlas2/review-jobs";
import { freshApprovedCanon } from "@/lib/atlas2/source-lifecycle";
import { getProject, saveProject } from "@/lib/atlas2/store";
import { visibleChapters } from "@/lib/atlas2/source-lifecycle";
import { trackRoute } from "@/lib/atlas-route-tracking";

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
  let body: { chapterId?: string; draftLabel?: string; draft?: string; scope?: "selection" | "scene" | "chapter" | "multi-chapter" };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "본문(JSON)을 읽지 못했습니다." }, { status: 400 });
  }
  const chapter = body.chapterId ? findChapter(project, body.chapterId) : visibleChapters(project)[0] || null;
  const draft = (body.draft || chapter?.content || "").trim();
  const draftLabel = (body.draftLabel || chapter?.title || "초안").trim();
  if (draft.length < 10) return NextResponse.json({ error: "검수할 초안이 너무 짧습니다." }, { status: 400 });
  const job = await createReviewJob({
    projectId: id,
    chapterId: chapter?.id,
    scope: body.scope || "chapter",
    draftLabel,
    draft,
    chapterVersion: chapter?.version || 1,
    canonSnapshotIds: freshApprovedCanon(project, chapter?.order).map((candidate) => candidate.id),
  });
  const processed = await processReviewJob({ job, project, draftLabel, draft });
  if (processed.review) {
    project.reviews.unshift(processed.review);
    project.reviews = project.reviews.slice(0, 20);
    await saveProject(project, auth.actor.userId);
  }
  return NextResponse.json({
    job: processed,
    approvedCanonCount: approvedCanonCount(project, chapter?.order),
    revalidationExcludedCount: revalidationExcludedCount(project),
  });
}

export const POST = trackRoute("review.job_started", handlePOST);
