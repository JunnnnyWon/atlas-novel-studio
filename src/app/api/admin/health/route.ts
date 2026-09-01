import { NextResponse } from "next/server";
import { requirePlatformAdminOrBreakglass } from "@/lib/atlas-admin-auth";
import { readAdminHealth } from "@/lib/atlas-admin-store";
import { recordOpsEvent } from "@/lib/atlas-ops-events";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await requirePlatformAdminOrBreakglass(request);
  if (!auth.ok) return auth.response;
  if (auth.breakglass) {
    await recordOpsEvent({ type: "admin.breakglass" });
  }
  return NextResponse.json({
    ...(await readAdminHealth()),
    breakglass: auth.breakglass,
  });
}
