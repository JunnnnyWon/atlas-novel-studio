import { NextResponse } from "next/server";
import { requirePlatformAdmin } from "@/lib/atlas-admin-auth";
import { readAdminUsage } from "@/lib/atlas-admin-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await requirePlatformAdmin(request);
  if (!auth.ok) return auth.response;
  const url = new URL(request.url);
  return NextResponse.json(await readAdminUsage({
    days: Number(url.searchParams.get("days") || "7"),
    provider: url.searchParams.get("provider") || undefined,
    projectId: url.searchParams.get("projectId") || undefined,
  }));
}
