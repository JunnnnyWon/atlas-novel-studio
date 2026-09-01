import { NextResponse } from "next/server";
import { requirePlatformAdmin } from "@/lib/atlas-admin-auth";
import { readAdminOverview } from "@/lib/atlas-admin-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await requirePlatformAdmin(request);
  if (!auth.ok) return auth.response;
  const revealEmails = new URL(request.url).searchParams.get("emails") === "full";
  const overview = await readAdminOverview(revealEmails);
  return NextResponse.json(overview);
}
