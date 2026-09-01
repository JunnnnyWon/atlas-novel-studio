import { NextResponse } from "next/server";
import { requirePlatformAdmin } from "@/lib/atlas-admin-auth";
import { readAdminProjectDetail } from "@/lib/atlas-admin-store";
import { recordOpsEvent } from "@/lib/atlas-ops-events";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requirePlatformAdmin(request);
  if (!auth.ok) return auth.response;
  const { id } = await params;
  const payload = await readAdminProjectDetail(id);
  if (!payload) return NextResponse.json({ error: "작품을 찾을 수 없습니다." }, { status: 404 });
  await recordOpsEvent({
    type: "admin.project_view",
    actorUserId: auth.actor.userId,
    projectId: id,
    tenantId: "atlas2",
  });
  return NextResponse.json(payload);
}
