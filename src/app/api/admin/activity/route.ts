import { NextResponse } from "next/server";
import { requirePlatformAdmin } from "@/lib/atlas-admin-auth";
import { readAdminActivity } from "@/lib/atlas-admin-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await requirePlatformAdmin(request);
  if (!auth.ok) return auth.response;
  const url = new URL(request.url);
  return NextResponse.json(await readAdminActivity({
    limit: Number(url.searchParams.get("limit") || "40"),
    type: url.searchParams.get("type") || undefined,
    projectId: url.searchParams.get("projectId") || undefined,
    userId: url.searchParams.get("userId") || undefined,
    revealEmails: url.searchParams.get("emails") === "full",
  }));
}
