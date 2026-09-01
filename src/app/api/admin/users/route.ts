import { NextResponse } from "next/server";
import { requirePlatformAdmin } from "@/lib/atlas-admin-auth";
import { readAdminUsers } from "@/lib/atlas-admin-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await requirePlatformAdmin(request);
  if (!auth.ok) return auth.response;
  const url = new URL(request.url);
  return NextResponse.json(await readAdminUsers({
    filter: url.searchParams.get("filter") || undefined,
    revealEmails: url.searchParams.get("emails") === "full",
    limit: Number(url.searchParams.get("limit") || "100"),
  }));
}
