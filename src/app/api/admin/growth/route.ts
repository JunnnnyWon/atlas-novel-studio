import { NextResponse } from "next/server";
import { requirePlatformAdmin } from "@/lib/atlas-admin-auth";
import { readAdminGrowth } from "@/lib/atlas-admin-growth";
import { trackServerEvent } from "@/lib/atlas-analytics";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await requirePlatformAdmin(request);
  if (!auth.ok) return auth.response;
  const url = new URL(request.url);
  const report = await readAdminGrowth({
    days: Number(url.searchParams.get("days") || 30),
    includeInternal: url.searchParams.get("internal") === "1",
    revealEmails: url.searchParams.get("reveal") === "1",
  });
  void trackServerEvent(request, "admin.growth_viewed", { userId: auth.actor.userId, props: { days: report.days } });
  return NextResponse.json(report);
}
