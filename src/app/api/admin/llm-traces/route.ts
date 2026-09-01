import { NextResponse } from "next/server";
import { requirePlatformAdmin } from "@/lib/atlas-admin-auth";
import { readAdminLlmTraces } from "@/lib/atlas-admin-store";
import { recordOpsEvent } from "@/lib/atlas-ops-events";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await requirePlatformAdmin(request);
  if (!auth.ok) return auth.response;
  const url = new URL(request.url);
  const projectId = url.searchParams.get("projectId") || undefined;
  const payload = await readAdminLlmTraces({
    projectId,
    userId: url.searchParams.get("userId") || undefined,
    limit: Number(url.searchParams.get("limit") || "30"),
  });
  await recordOpsEvent({
    type: "admin.llm_view",
    actorUserId: auth.actor.userId,
    projectId,
    tenantId: "atlas2",
  });
  return NextResponse.json(payload);
}
