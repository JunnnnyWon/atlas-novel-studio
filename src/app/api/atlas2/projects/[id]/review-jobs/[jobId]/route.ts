import { NextResponse } from "next/server";
import { requireAtlas2Project } from "@/lib/atlas2/access";
import { approvedCanonCount, getReviewJob, revalidationExcludedCount } from "@/lib/atlas2/review-jobs";
import { getProject } from "@/lib/atlas2/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string; jobId: string }> },
) {
  const { id, jobId } = await params;
  const auth = await requireAtlas2Project(request, id, "read");
  if (!auth.ok) return auth.response;
  const job = await getReviewJob(id, jobId);
  if (!job) return NextResponse.json({ error: "점검 작업을 찾을 수 없습니다." }, { status: 404 });
  const project = await getProject(id);
  return NextResponse.json({
    job,
    approvedCanonCount: project ? approvedCanonCount(project) : 0,
    revalidationExcludedCount: project ? revalidationExcludedCount(project) : 0,
  });
}
