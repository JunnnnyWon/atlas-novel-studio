import { NextResponse } from "next/server";
import { requirePlatformAdmin } from "@/lib/atlas-admin-auth";
import { readAdminUserDetail } from "@/lib/atlas-admin-store";
import { recordOpsEvent } from "@/lib/atlas-ops-events";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requirePlatformAdmin(request);
  if (!auth.ok) return auth.response;
  const { id } = await params;
  const payload = await readAdminUserDetail(id);
  if (!payload) return NextResponse.json({ error: "사용자를 찾을 수 없습니다." }, { status: 404 });
  await recordOpsEvent({
    type: "admin.project_view",
    actorUserId: auth.actor.userId,
    tenantId: "atlas2",
  });
  return NextResponse.json(payload);
}
