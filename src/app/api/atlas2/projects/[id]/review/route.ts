import { NextResponse } from "next/server";
import { getProject, newId } from "@/lib/atlas2/store";
import { updateProjectWithRetry } from "@/lib/atlas2/project-update";
import { runReview } from "@/lib/atlas2/ai";
import type { DraftReview } from "@/lib/atlas2/types";
import { guardAtlas2MutationOrigin, requireAtlas2Project } from "@/lib/atlas2/access";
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

  let body: { draftLabel?: string; draft?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "본문(JSON)을 읽지 못했습니다." }, { status: 400 });
  }
  const draft = (body.draft || "").trim();
  const draftLabel = (body.draftLabel || "초안").trim();
  if (draft.length < 10) return NextResponse.json({ error: "검수할 초안이 너무 짧습니다." }, { status: 400 });

  const run = await runReview(project, draftLabel, draft);
  const review: DraftReview = {
    id: newId("rev"),
    createdAt: Date.now(),
    draftLabel,
    issues: run.issues,
    summary: run.summary,
    provider: run.provider,
    fallback: run.fallback,
  };
  await updateProjectWithRetry(id, auth.actor.userId, (latest) => {
    latest.reviews = [review, ...latest.reviews.filter((item) => item.id !== review.id)].slice(0, 20);
  });
  return NextResponse.json({ review });
}

export const POST = trackRoute("review.run", handlePOST, {
  requestJson: true,
  responseJson: true,
  props: ({ requestBody, responseBody }) => {
    const issues = field<Array<{ severity?: string }>>(responseBody, "review", "issues") ?? [];
    return {
      provider: field(responseBody, "review", "provider"),
      fallback: field(responseBody, "review", "fallback"),
      issues: issues.length,
      critical: issues.filter((issue) => issue.severity === "critical").length,
      warnings: issues.filter((issue) => issue.severity === "warning").length,
      chars: lengthOf(field(requestBody, "draft")),
    };
  },
});
