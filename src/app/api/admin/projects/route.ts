import { NextResponse } from "next/server";
import { requirePlatformAdmin } from "@/lib/atlas-admin-auth";
import { readAdminProjects } from "@/lib/atlas-admin-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await requirePlatformAdmin(request);
  if (!auth.ok) return auth.response;
  const limit = Number(new URL(request.url).searchParams.get("limit") || "100");
  return NextResponse.json(await readAdminProjects({ limit }));
}
