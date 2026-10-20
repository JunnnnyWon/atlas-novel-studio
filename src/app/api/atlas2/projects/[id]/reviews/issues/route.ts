import { NextResponse } from "next/server";
import { guardAtlas2MutationOrigin, requireAtlas2Project } from "@/lib/atlas2/access";
import { recordAuditEvent } from "@/lib/atlas2/collaboration";
import { isReviewIssueResolution, patchReviewIssue } from "@/lib/atlas2/review-issues";
import { getProject, saveProject } from "@/lib/atlas2/store";
import { field, trackRoute } from "@/lib/atlas-route-tracking";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function handlePATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const originResponse = guardAtlas2MutationOrigin(request);
  if (originResponse) return originResponse;
  const auth = await requireAtlas2Project(request, id, "write");
  if (!auth.ok) return auth.response;
  const project = await getProject(id);
  if (!project) return NextResponse.json({ error: "작품을 찾을 수 없습니다." }, { status: 404 });
  let body: { reviewId?: string; issueId?: string; resolution?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "본문(JSON)을 읽지 못했습니다." }, { status: 400 });
  }
  if (!body.reviewId || !body.issueId || !isReviewIssueResolution(body.resolution)) {
    return NextResponse.json({ error: "점검 항목과 처리를 고르세요." }, { status: 400 });
  }
  const issue = patchReviewIssue(project, body.reviewId, body.issueId, body.resolution);
  if (!issue) return NextResponse.json({ error: "점검 항목을 찾을 수 없습니다." }, { status: 404 });
  await saveProject(project, auth.actor.userId);
  if (body.resolution === "reported") {
    await recordAuditEvent({
      projectId: id,
      actorId: auth.actor.userId,
      action: "review.report",
      chapterId: issue.chapterId,
      candidateId: issue.id,
    });
  }
  return NextResponse.json({ ok: true, issue });
}

export const PATCH = trackRoute("review.issue_updated", handlePATCH, {
  requestJson: true,
  props: ({ requestBody }) => ({ resolution: field(requestBody, "resolution") }),
});
