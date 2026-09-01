import { NextResponse } from "next/server";
import { requirePlatformAdmin } from "@/lib/atlas-admin-auth";
import { readAdminProjectPrompt } from "@/lib/atlas-admin-store";
import { recordOpsEvent } from "@/lib/atlas-ops-events";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requirePlatformAdmin(request);
  if (!auth.ok) return auth.response;
  const { id } = await params;
  const url = new URL(request.url);
  const payload = await readAdminProjectPrompt({
    projectId: id,
    task: url.searchParams.get("task") || "overview",
    question: url.searchParams.get("question") || undefined,
    chapterId: url.searchParams.get("chapterId") || undefined,
  });
  if (payload && "error" in payload) {
    return NextResponse.json({ error: "지원하지 않는 task입니다." }, { status: 400 });
  }
  if (!payload) return NextResponse.json({ error: "작품을 찾을 수 없습니다." }, { status: 404 });
  await recordOpsEvent({
    type: "admin.llm_view",
    actorUserId: auth.actor.userId,
    projectId: id,
    tenantId: "atlas2",
    meta: { task: payload.task },
  });
  return NextResponse.json(payload);
}
